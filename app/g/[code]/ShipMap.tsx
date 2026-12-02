'use client';
import { useEffect, useState } from 'react';
import { ROOMS, ROOM_BY_ID, adjacent, COLOR_HEX, type Color, type RoomId } from '@/lib/map';
import type { HistoryEntry, Scene } from '@/lib/events';

const W = 110, H = 70, GAP = 30;
const px = (x: number) => x * (W + GAP) + 5;
const py = (y: number) => y * (H + GAP) + 5;
const DOT = 7;

type DotState = { room: RoomId; dead: boolean };
type Frame = { dots: Map<Color, DotState>; broken: RoomId[]; flash: RoomId[] };

function fromScene(scene: Scene, me: Color): Frame {
  const dots = new Map<Color, DotState>();
  for (const [room, s] of Object.entries(scene.rooms)) {
    for (const c of s!.players) dots.set(c, { room: room as RoomId, dead: false });
    for (const c of s!.bodies) dots.set(c, { room: room as RoomId, dead: true });
  }
  dots.set(me, { room: scene.me, dead: !scene.alive });
  return { dots, broken: scene.broken, flash: [] };
}

// Break one turn into frames: before, what happened in place, the walking, and after.
export function framesFor(prev: Scene | null, entry: HistoryEntry, me: Color): Frame[] {
  const end = fromScene(entry.end, me);
  if (!prev || entry.kind !== 'turn') return [end];
  const f0 = fromScene(prev, me);
  const f1: Frame = { dots: new Map(f0.dots), broken: [...f0.broken], flash: [] };
  for (const e of entry.events) {
    switch (e.k) {
      case 'kill': f1.dots.set(e.victim, { room: e.room, dead: true }); break;
      case 'died': f1.dots.set(me, { room: e.room, dead: true }); break;
      case 'heal': f1.dots.set(e.target, { room: e.room, dead: false }); break;
      case 'revived': f1.dots.set(me, { room: e.room, dead: false }); break;
      case 'sabotage': f1.broken.push(e.room); f1.flash.push(e.room); break;
      case 'repair': f1.broken = f1.broken.filter((r) => r !== e.room); break;
      case 'arrive': case 'pass': case 'with':
        if (!f1.dots.has(e.who)) f1.dots.set(e.who, { room: e.from, dead: false });
        break;
    }
  }
  const f2: Frame = { dots: new Map(f1.dots), broken: f1.broken, flash: [] };
  for (const e of entry.events) {
    if (e.k === 'move' || e.k === 'leave' || e.k === 'arrive' || e.k === 'pass' || e.k === 'with') {
      f2.dots.set(e.who, { room: e.to, dead: false });
    }
  }
  return [f0, f1, f2, end];
}

const PHASE_MS = [700, 1100, 1300];

function slot(room: RoomId, i: number) {
  const r = ROOM_BY_ID[room];
  return { x: px(r.x) + 15 + (i % 5) * 20, y: py(r.y) + 40 + Math.floor(i / 5) * 18 };
}

export default function ShipMap({
  me, scene, replay, here, canMove, onMove, taskRooms,
}: {
  me: Color;
  scene: Scene;
  replay: { frames: Frame[]; id: number } | null;
  here: RoomId;
  canMove: boolean;
  onMove: (to: RoomId) => void;
  taskRooms: RoomId[];
}) {
  const [phase, setPhase] = useState(0);
  const [done, setDone] = useState(true);
  // Once a replay finishes, the map goes back to showing what you can see right now.
  const playing = Boolean(replay && replay.frames.length > 1 && !done);

  useEffect(() => {
    if (!replay) return;
    setPhase(0);
    setDone(false);
    const timers: ReturnType<typeof setTimeout>[] = [];
    let t = 0;
    PHASE_MS.forEach((ms, i) => {
      t += ms;
      timers.push(setTimeout(() => setPhase(i + 1), t));
    });
    timers.push(setTimeout(() => setDone(true), t + 1200));
    return () => timers.forEach(clearTimeout);
  }, [replay]);

  const frames = playing ? replay!.frames : [fromScene(scene, me)];
  const current = Math.min(phase, frames.length - 1);
  const frame = frames[current];

  // Every color that appears in any frame gets a dot. Outside the frames it shows in, it fades away in place.
  const colors = new Set<Color>();
  for (const f of frames) for (const c of f.dots.keys()) colors.add(c);
  const placed = frames.map((f) => {
    const counts = new Map<RoomId, number>();
    const pos = new Map<Color, { x: number; y: number }>();
    const order = [...f.dots.entries()].sort(([a], [b]) => (a === me ? -1 : b === me ? 1 : a.localeCompare(b)));
    for (const [c, d] of order) {
      const n = counts.get(d.room) ?? 0;
      counts.set(d.room, n + 1);
      pos.set(c, slot(d.room, n));
    }
    return pos;
  });
  function where(c: Color) {
    const shown = frame.dots.get(c);
    if (shown) return { ...placed[current].get(c)!, dead: shown.dead, visible: true };
    // Not visible now: hold the nearest known spot, faded out.
    for (let d = 1; d < frames.length; d++) {
      for (const i of [current - d, current + d]) {
        const f = frames[i];
        if (f?.dots.has(c)) return { ...placed[i].get(c)!, dead: f.dots.get(c)!.dead, visible: false };
      }
    }
    return { x: 0, y: 0, dead: false, visible: false };
  }

  const next = new Set(adjacent(here));
  const edges: [RoomId, RoomId][] = [];
  for (const r of ROOMS) for (const a of adjacent(r.id)) if (r.id < a) edges.push([r.id, a]);

  return (
    <svg viewBox={`0 0 ${3 * W + 2 * GAP + 10} ${3 * H + 2 * GAP + 10}`} className="map" role="img" aria-label="Ship map">
      {edges.map(([a, b]) => {
        const A = ROOM_BY_ID[a], B = ROOM_BY_ID[b];
        return (
          <line key={a + b} className="hall"
            x1={px(A.x) + W / 2} y1={py(A.y) + H / 2} x2={px(B.x) + W / 2} y2={py(B.y) + H / 2} />
        );
      })}
      {ROOMS.map((r) => {
        const isHere = r.id === here;
        const isNext = canMove && !playing && next.has(r.id);
        const broken = frame.broken.includes(r.id);
        const seen = r.id in scene.rooms;
        return (
          <g key={r.id}
            className={`room ${isHere ? 'here' : ''} ${isNext ? 'next' : ''} ${broken ? 'broken' : ''} ${frame.flash.includes(r.id) ? 'flash' : ''} ${seen ? 'seen' : ''}`}
            onClick={isNext ? () => onMove(r.id) : undefined}>
            <rect x={px(r.x)} y={py(r.y)} width={W} height={H} rx={12} />
            <text x={px(r.x) + W / 2} y={py(r.y) + 20} textAnchor="middle">{r.name}</text>
            {r.cameras && <text x={px(r.x) + 8} y={py(r.y) + 64} className="tag">CAM</text>}
            {r.hide && <text x={px(r.x) + 8} y={py(r.y) + 64} className="tag">HIDE</text>}
            {broken && <text x={px(r.x) + W - 8} y={py(r.y) + 64} textAnchor="end" className="tag bad">BROKEN</text>}
            {taskRooms.includes(r.id) && <circle cx={px(r.x) + W - 10} cy={py(r.y) + 10} r={4} className="taskdot" />}
          </g>
        );
      })}
      {[...colors].map((c) => {
        const p = where(c);
        return (
          <g key={c} className={`pawn ${c === me ? 'me' : ''}`}
            style={{ transform: `translate(${p.x}px, ${p.y}px)`, opacity: p.visible ? 1 : 0 }}>
            <circle r={DOT} fill={COLOR_HEX[c]} />
            {p.dead && <path d={`M-${DOT} -${DOT} L${DOT} ${DOT} M${DOT} -${DOT} L-${DOT} ${DOT}`} className="x" />}
          </g>
        );
      })}
    </svg>
  );
}
