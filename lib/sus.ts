// Pull the suspicious moments out of one player's own history.
import { roomName, type Color, type RoomId } from './map.ts';
import type { HistoryEntry, Part, Scene } from './events.ts';

export interface SusMoment {
  index: number; // which history entry, for replays
  turn: number;
  who: Color;
  kind: 'sus' | 'doctor'; // 'doctor' moments only matter to killers
  weight: number; // 3 = caught in the act, 2 = fishy, 1 = worth a thought
  parts: Part[];
}

const bodiesIn = (s: Scene | undefined, r: RoomId) => s?.rooms[r]?.bodies ?? [];

export function findSus(history: HistoryEntry[], me: Color): SusMoment[] {
  const out: SusMoment[] = [];
  const brokenSince = new Map<RoomId, number>(); // room -> history index when I first saw it broken
  const bodiesSeen = new Set<string>(); // `${color}@${room}` I have already noticed

  history.forEach((h, index) => {
    const prev = history[index - 1]?.end;
    const end = h.end;
    const add = (who: Color, weight: number, parts: Part[], kind: SusMoment['kind'] = 'sus') => {
      if (who !== me) out.push({ index, turn: h.turn, who, kind, weight, parts });
    };
    const c = (color: Color, dead = false): Part => ({ color, dead });

    // Rooms that had a body during this turn, as far as I could tell.
    const bodyRoom = (r: RoomId) =>
      bodiesIn(prev, r).length > 0 || bodiesIn(end, r).length > 0 ||
      h.events.some((e) => e.k === 'kill' && e.room === r);

    for (const r of end.broken) if (!brokenSince.has(r)) brokenSince.set(r, index);
    for (const e of h.events) if (e.k === 'sabotage') brokenSince.set(e.room, index);
    for (const r of [...brokenSince.keys()]) if (!end.broken.includes(r)) brokenSince.delete(r);
    const freshlyBroken = (r: RoomId) => brokenSince.has(r) && index - brokenSince.get(r)! <= 1;

    if (h.kind !== 'turn') return;
    const screams = new Set(h.events.flatMap((e) => (e.k === 'scream' ? [e.room] : [])));
    const onCam = (e: { cam?: boolean }) => (e.cam ? ' (on camera)' : '');

    for (const e of h.events) {
      switch (e.k) {
        case 'kill':
          if (!e.me) add(e.who, 3, ['You saw ', c(e.who), ' take out ', c(e.victim, true), ` in ${roomName(e.room)}${onCam(e)}.`]);
          break;
        case 'sabotage':
          if (!e.me) add(e.who, 3, ['You saw ', c(e.who), ` sabotage ${roomName(e.room)}${onCam(e)}.`]);
          break;
        case 'hideSeen':
          add(e.who, 2, ['You caught ', c(e.who), ` sneaking into a hiding spot in ${roomName(e.room)}${onCam(e)}.`]);
          break;
        case 'unhideSeen':
          add(e.who, 2, ['You caught ', c(e.who), ` climbing out of a hiding spot in ${roomName(e.room)}${onCam(e)}.`]);
          break;
        case 'heal':
          if (!e.me) add(e.who, 3, ['You saw ', c(e.who), ' revive ', c(e.target), '. That has to be the doctor.'], 'doctor');
          break;
        case 'arrive':
          if (screams.has(e.from)) add(e.who, 2, [c(e.who), ` came in from ${roomName(e.from)} right after you heard a scream there.`]);
          break;
        case 'leave':
        case 'pass': {
          const from = e.from;
          if (screams.has(from)) {
            add(e.who, 2, [c(e.who), ` came out of ${roomName(from)} right after you heard a scream there.`]);
          } else if (bodyRoom(from)) {
            add(e.who, 2, [c(e.who), ` was leaving ${roomName(from)}, where there was a body.`]);
          } else if (freshlyBroken(from)) {
            add(e.who, 1, [c(e.who), ` was leaving ${roomName(from)} right after it was sabotaged.`]);
          }
          break;
        }
      }
    }

    // Who was standing around a fresh body or a freshly broken room.
    for (const [room, sight] of Object.entries(end.rooms)) {
      const r = room as RoomId;
      const newBodies = sight!.bodies.filter((b) => !bodiesSeen.has(`${b}@${r}`));
      for (const b of sight!.bodies) bodiesSeen.add(`${b}@${r}`);
      const warm = sight!.fresh ?? [];
      for (const p of sight!.players) {
        if (warm.length) {
          add(p, 2, [c(p), ` was in ${roomName(r)} with `, c(warm[0], true), "'s still-warm body."]);
        } else if (newBodies.length) {
          add(p, 1, [c(p), ` was in ${roomName(r)}, right next to the body of `, c(newBodies[0], true), '.']);
        } else if (freshlyBroken(r) && !h.events.some((e) => e.k === 'sabotage' && e.who === p)) {
          add(p, 1, [c(p), ` was hanging around ${roomName(r)} after it was sabotaged.`]);
        }
      }
    }
  });
  return out;
}

// Group by color: who looks most suspicious to this player.
export function susTally(moments: SusMoment[], kind: SusMoment['kind'] = 'sus') {
  const t = new Map<Color, { score: number; count: number }>();
  for (const m of moments) {
    if (m.kind !== kind) continue;
    const v = t.get(m.who) ?? { score: 0, count: 0 };
    v.score += m.weight;
    v.count += 1;
    t.set(m.who, v);
  }
  return [...t.entries()].sort((a, b) => b[1].score - a[1].score);
}

// A killer's best guess at who the doctor is: the living non-killer it has the most doctor moments on.
export function doctorGuess(
  history: HistoryEntry[], me: Color,
  game: { players: { color: Color; alive: boolean; role: string }[] },
): Color | null {
  for (const [c] of susTally(findSus(history, me), 'doctor')) {
    const p = game.players.find((x) => x.color === c);
    if (p?.alive && p.role !== 'killer') return c;
  }
  return null;
}

// Index of the entry right after the most recent meeting (or 0).
export function sinceLastMeeting(history: HistoryEntry[]): number {
  for (let i = history.length - 1; i >= 0; i--) if (history[i].kind === 'meeting') return i + 1;
  return 0;
}
