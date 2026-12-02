// Pure game engine. No I/O here, so it can be tested and run anywhere.
import {
  ROOMS, ROOM_BY_ID, COLORS, MEETING_ROOM, adjacent, roomName, stepToward,
  type Color, type RoomId,
} from './map.ts';
import { findSus, doctorGuess, susTally } from './sus.ts';
import type { GameEvent, HistoryEntry, Scene } from './events.ts';

export type Role = 'killer' | 'doctor' | 'worker';
export type Phase = 'lobby' | 'play' | 'meeting' | 'over';

export interface Task { room: RoomId; name: string; done: boolean }

export interface Suspicion { color: Color; turn: number; why: string }

export interface Player {
  color: Color;
  name: string;
  human: boolean;
  device: string | null;
  role: Role;
  room: RoomId;
  alive: boolean;
  ejected: boolean;
  hidden: boolean;
  meetingsLeft: number;
  lastKillTurn: number;
  diedTurn?: number;
<<<<<<< HEAD
  foggy?: boolean; // revived: back to work, but too foggy to vote for the rest of the game
=======
>>>>>>> c80ba05baf2cb64e9e825f1742e1e714b2861c73
  reported?: boolean; // a body can only be reported once
  suspect: Suspicion | null;
}

export type Action =
  | { type: 'move'; to: RoomId }
  | { type: 'task'; index: number }
  | { type: 'kill'; target: Color }
  | { type: 'heal'; target: Color }
  | { type: 'sabotage' }
  | { type: 'repair' }
  | { type: 'hide' }
  | { type: 'wait' }
  | { type: 'meeting' }
  | { type: 'report'; body: Color };

export type Vote = Color | 'skip';

export interface Meeting {
  calledBy: Color;
  votes: Partial<Record<Color, Vote>>;
}

export interface Game {
  code: string;
  createdAt: number;
  phase: Phase;
  turn: number;
  hostDevice: string;
  players: Player[];
  pending: Partial<Record<Color, Action>>;
  history: Partial<Record<Color, HistoryEntry[]>>;
  tasks: Task[]; // the crew's shared task list
  broken: RoomId[];
  brokenAt: Partial<Record<RoomId, number>>; // turn each broken room was sabotaged
  news: GameEvent[];
  meeting: Meeting | null;
  winner: 'crew' | 'killers' | null;
  winReason: string;
}

// The crew shares one task list. 18 is every task on the ship.
export const SHARED_TASKS = 18;
export const MEETINGS_PER_PLAYER = 1;
// A sabotaged room left broken for this many turns hands the killers the win.
export const SABOTAGE_TURNS = 10;

type Rng = () => number;

function pick<T>(arr: T[], rng: Rng): T {
  return arr[Math.floor(rng() * arr.length)];
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class GameError extends Error {}

// ---------- Lobby ----------

export function newGame(code: string, hostDevice: string): Game {
  return {
    code,
    createdAt: Date.now(),
    phase: 'lobby',
    turn: 0,
    hostDevice,
    players: COLORS.map((color) => ({
      color,
      name: color,
      human: false,
      device: null,
      role: 'worker',
      room: MEETING_ROOM,
      alive: true,
      ejected: false,
      hidden: false,
      meetingsLeft: MEETINGS_PER_PLAYER,
      lastKillTurn: -10,
      suspect: null,
    })),
    pending: {},
    history: {},
    tasks: [],
    broken: [],
    brokenAt: {},
    news: [],
    meeting: null,
    winner: null,
    winReason: '',
  };
}

export function player(game: Game, color: Color): Player {
  const p = game.players.find((x) => x.color === color);
  if (!p) throw new GameError(`No player ${color}`);
  return p;
}

export function claim(game: Game, device: string, color: Color, name: string): void {
  if (game.phase !== 'lobby') throw new GameError('The game has already started.');
  const p = player(game, color);
  if (p.human) throw new GameError(`${color} is already taken.`);
  p.human = true;
  p.device = device;
  const clean = name.trim().slice(0, 16);
  p.name = clean || color;
}

export function start(game: Game, device: string, rng: Rng = Math.random): void {
  if (game.phase !== 'lobby') throw new GameError('The game has already started.');
  if (device !== game.hostDevice) throw new GameError('Only the host can start the game.');
  if (!game.players.some((p) => p.human)) throw new GameError('At least one person needs to pick a color.');

  const roles: Role[] = ['killer', 'killer', 'doctor', ...Array(game.players.length - 3).fill('worker')];
  const shuffled = shuffle(roles, rng);
  const allTasks = ROOMS.flatMap((r) => r.tasks.map((name) => ({ room: r.id, name })));

  game.players.forEach((p, i) => {
    p.role = shuffled[i];
    p.room = MEETING_ROOM;
  });
  game.tasks = shuffle(allTasks, rng).slice(0, SHARED_TASKS).map((t) => ({ ...t, done: false }));

  game.phase = 'play';
  game.turn = 1;
  game.news = [];
  for (const p of game.players) record(game, p.color, 'start', [{ k: 'start' }]);
}

// ---------- What a player can see ----------

export function visibleIn(game: Game, room: RoomId, except?: Color) {
  return {
    players: game.players
      .filter((p) => p.alive && !p.hidden && p.room === room && p.color !== except)
      .map((p) => p.color),
    bodies: game.players
      .filter((p) => !p.alive && !p.ejected && p.room === room)
      .map((p) => p.color),
  };
}

// Rooms whose camera feeds a player in `room` can watch right now.
export function cameraRooms(game: Game, room: RoomId): RoomId[] {
  const cams = ROOM_BY_ID[room].cameras;
  if (!cams || game.broken.includes(room)) return [];
  return cams;
}

// `freshTurn`: bodies that fell on this turn are still warm.
export function sceneFor(game: Game, color: Color, freshTurn = game.turn): Scene {
  const p = player(game, color);
  const rooms: Scene['rooms'] = {};
  const sight = (r: RoomId, except?: Color) => {
    const s = visibleIn(game, r, except);
    const fresh = s.bodies.filter((b) => player(game, b).diedTurn === freshTurn);
    return fresh.length ? { ...s, fresh } : s;
  };
  if (!p.ejected) {
    rooms[p.room] = sight(p.room, p.color);
    if (p.alive) for (const r of cameraRooms(game, p.room)) rooms[r] = sight(r);
  }
  return { me: p.room, alive: p.alive, rooms, broken: [...game.broken] };
}

function record(game: Game, color: Color, kind: HistoryEntry['kind'], events: GameEvent[]) {
  const list = (game.history[color] ??= []);
  list.push({ turn: game.turn, kind, events, end: sceneFor(game, color) });
}

export interface Option { label: string; action: Action; kind: string }

export function optionsFor(game: Game, color: Color): Option[] {
  const p = player(game, color);
  if (game.phase !== 'play' || !p.alive) return [];
  const opts: Option[] = [];
  const here = visibleIn(game, p.room, p.color);
  const broken = game.broken.includes(p.room);

  if (p.role === 'killer') {
    for (const c of here.players) {
      if (player(game, c).role !== 'killer') {
        opts.push({ label: `Take out ${c}`, action: { type: 'kill', target: c }, kind: 'kill' });
      }
    }
  }
  if (p.role === 'doctor') {
    for (const c of here.bodies) {
      opts.push({ label: `Revive ${c}`, action: { type: 'heal', target: c }, kind: 'heal' });
    }
  }
  if (broken) {
    opts.push({ label: `Repair ${roomName(p.room)}`, action: { type: 'repair' }, kind: 'repair' });
  } else {
    // Crew work on what's left. Killers can fake any task in the room, done or not.
    game.tasks.forEach((t, index) => {
      if (t.room === p.room && (!t.done || p.role === 'killer')) {
        const label = p.role === 'killer' ? `Fake a task: ${t.name}${t.done ? ' (already done)' : ''}` : `Do task: ${t.name}`;
        opts.push({ label, action: { type: 'task', index }, kind: 'task' });
      }
    });
    if (p.role === 'killer' && game.broken.length === 0) {
      // One sabotage at a time, like a real emergency.
      opts.push({ label: `Sabotage ${roomName(p.room)}`, action: { type: 'sabotage' }, kind: 'sabotage' });
    }
  }
  for (const to of adjacent(p.room)) {
    opts.push({ label: `Walk to ${roomName(to)}`, action: { type: 'move', to }, kind: 'move' });
  }
  if (p.role === 'killer' && ROOM_BY_ID[p.room].hide) {
    opts.push({
      label: p.hidden ? 'Stay hidden' : `Hide in ${roomName(p.room)}`,
      action: { type: 'hide' }, kind: 'hide',
    });
  }
  opts.push({
    label: cameraRooms(game, p.room).length ? 'Stay and watch the cameras' : 'Stay put and look around',
    action: { type: 'wait' }, kind: 'wait',
  });
  for (const b of here.bodies.filter((c) => !player(game, c).reported)) {
    opts.push({ label: `Report ${b}'s body`, action: { type: 'report', body: b }, kind: 'meeting' });
  }
  if (p.meetingsLeft > 0 && p.room === MEETING_ROOM) {
    opts.push({ label: 'Call an emergency meeting', action: { type: 'meeting' }, kind: 'meeting' });
  }
  return opts;
}

function sameAction(a: Action, b: Action): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function describeAction(a: Action): string {
  switch (a.type) {
    case 'move': return `Walk to ${roomName(a.to)}`;
    case 'task': return 'Do a task';
    case 'kill': return `Take out ${a.target}`;
    case 'heal': return `Revive ${a.target}`;
    case 'sabotage': return 'Sabotage';
    case 'repair': return 'Repair';
    case 'hide': return 'Hide';
    case 'wait': return 'Stay put';
    case 'meeting': return 'Call a meeting';
    case 'report': return `Report ${a.body}'s body`;
  }
}

// ---------- Turns ----------

export function humansWaiting(game: Game): Color[] {
  if (game.phase === 'play') {
    return game.players.filter((p) => p.human && p.alive && !game.pending[p.color]).map((p) => p.color);
  }
  if (game.phase === 'meeting' && game.meeting) {
    return game.players.filter((p) => p.human && canVote(p) && !game.meeting!.votes[p.color]).map((p) => p.color);
  }
  return [];
}

function ownSeat(game: Game, device: string, color: Color): Player {
  const p = player(game, color);
  if (!p.human || p.device !== device) throw new GameError(`${color} isn't played on this phone.`);
  return p;
}

export function act(game: Game, device: string, color: Color, action: Action, rng: Rng = Math.random): void {
  if (game.phase !== 'play') throw new GameError('It is not time to move.');
  const p = ownSeat(game, device, color);
  if (!p.alive) throw new GameError(`${color} is out of the game for now.`);
  if (!optionsFor(game, color).some((o) => sameAction(o.action, action))) {
    throw new GameError("That move isn't available.");
  }
  if (action.type === 'meeting') {
    p.meetingsLeft -= 1;
    startMeeting(game, color);
    return;
  }
  if (action.type === 'report') {
    startMeeting(game, color, action.body);
    return;
  }
  game.pending[color] = action;
  if (humansWaiting(game).length === 0) resolveTurn(game, rng);
}

// Host can push the turn along when someone wandered off. Missing players stay put.
export function force(game: Game, device: string, rng: Rng = Math.random): void {
  if (device !== game.hostDevice) throw new GameError('Only the host can do that.');
  if (game.phase === 'play') {
    for (const c of humansWaiting(game)) game.pending[c] = { type: 'wait' };
    resolveTurn(game, rng);
  } else if (game.phase === 'meeting' && game.meeting) {
    for (const c of humansWaiting(game)) game.meeting.votes[c] = 'skip';
    resolveMeeting(game, rng);
  }
}

function botAction(game: Game, p: Player, rng: Rng): Action {
  const opts = optionsFor(game, p.color);
  const of = (kind: string) => opts.filter((o) => o.kind === kind);
  const here = visibleIn(game, p.room, p.color);
  const history = game.history[p.color] ?? [];
  const goTo = (targets: RoomId[]): Action | null => {
    const next = stepToward(p.room, targets);
    return next ? { type: 'move', to: next } : null;
  };

  if (p.role === 'killer') {
    const kills = of('kill');
    const doctor = doctorGuess(history, p.color, game);
    // Computer killers only strike when nobody else (that they can see) is watching.
    // The suspected doctor always gets taken out when caught alone.
    if (kills.length && here.players.length === 1) {
      if (here.players[0] === doctor || rng() < 0.7) return kills[0].action;
    }
    // A hidden killer stays put while anyone is around.
    if (p.hidden && here.players.length > 0) return { type: 'hide' };
    if (of('sabotage').length && here.players.length === 0 && rng() < 0.15) return { type: 'sabotage' };
    if (!p.hidden && of('hide').length && here.players.length === 0 && rng() < 0.25) return { type: 'hide' };
  } else {
    // The doctor always revives, unless someone it finds sus is watching.
    const heals = of('heal');
    if (heals.length) {
      const sus = new Set(findSus(history, p.color).filter((m) => m.kind === 'sus').map((m) => m.who));
      if (!here.players.some((c) => sus.has(c))) return pick(heals, rng).action;
    }
    // Found a body? Usually report it.
    const fresh = of('meeting').filter((o) => o.action.type === 'report');
    if (fresh.length && rng() < 0.6) return fresh[0].action;
    // Half the time, deal with a broken room: fix it, or head there.
    if (game.broken.length && rng() < 0.5) {
      if (of('repair').length) return { type: 'repair' };
      const go = goTo(game.broken);
      if (go) return go;
    }
  }
  // Half the time, work on tasks: do one here, or head toward one. Killers fake it.
  if (rng() < 0.5) {
    const tasks = of('task');
    if (tasks.length) return pick(tasks, rng).action;
    const go = goTo(game.tasks.filter((t) => !t.done && !game.broken.includes(t.room)).map((t) => t.room));
    if (go) return go;
  }
  const moves = of('move');
  if (rng() < 0.75) return pick(moves, rng).action;
  return p.hidden ? { type: 'hide' } : { type: 'wait' };
}

function rememberSuspect(p: Player, color: Color, turn: number, why: string) {
  if (color === p.color) return;
  p.suspect = { color, turn, why };
}

type Move = { type: 'move'; to: RoomId };

export function resolveTurn(game: Game, rng: Rng = Math.random): void {
  const turn = game.turn;
  const alive = game.players.filter((p) => p.alive);

  // Bots choose now, looking at the same world the humans saw.
  const actions: Partial<Record<Color, Action>> = { ...game.pending };
  for (const p of alive) {
    if (!p.human) actions[p.color] = botAction(game, p, rng);
  }

  const events: Partial<Record<Color, GameEvent[]>> = {};
  const see = (c: Color, e: GameEvent) => (events[c] ??= []).push(e);
  const startRoom: Partial<Record<Color, RoomId>> = {};
  for (const p of game.players) startRoom[p.color] = p.room;

  // People who stay in a room for the turn see what happens in it.
  const watchers = (room: RoomId, ...not: Color[]) =>
    alive.filter((w) => w.alive && w.room === room && actions[w.color]?.type !== 'move' && !not.includes(w.color));
  // ...and so does anyone who stays at a camera station that covers it.
  const camWatchers = (room: RoomId, ...not: Color[]) =>
    alive.filter((w) => w.alive && w.room !== room && actions[w.color]?.type !== 'move' &&
      !not.includes(w.color) && cameraRooms(game, w.room).includes(room));
  const observers = (room: RoomId, ...not: Color[]) => [
    ...watchers(room, ...not).map((w) => ({ w, cam: false })),
    ...camWatchers(room, ...not).map((w) => ({ w, cam: true })),
  ];

  // 1. Hiding. It lasts until you do anything else, and anyone in the room can catch you at it.
  for (const p of alive) {
    const hiding = actions[p.color]?.type === 'hide';
    if (hiding && p.hidden) {
      see(p.color, { k: 'hide', room: p.room, again: true });
    } else if (hiding) {
      p.hidden = true;
      see(p.color, { k: 'hide', room: p.room });
      for (const { w, cam } of observers(p.room, p.color)) {
        see(w.color, { k: 'hideSeen', who: p.color, room: p.room, cam });
        rememberSuspect(w, p.color, turn, `saw ${p.color} sneak into a hiding spot`);
      }
    } else if (p.hidden) {
      p.hidden = false;
      see(p.color, { k: 'unhide', room: p.room });
      const inRoom = alive.filter((w) => w !== p && w.room === p.room).map((w) => ({ w, cam: false }));
      for (const { w, cam } of [...inRoom, ...camWatchers(p.room, p.color).map((w) => ({ w, cam: true }))]) {
        see(w.color, { k: 'unhideSeen', who: p.color, room: p.room, cam });
        rememberSuspect(w, p.color, turn, `saw ${p.color} come out of hiding`);
      }
    }
  }

  // 2. Kills.
  const killed = new Set<Color>();
  for (const k of alive) {
    const a = actions[k.color];
    if (a?.type !== 'kill') continue;
    const v = player(game, a.target);
    if (!v.alive || v.hidden || v.room !== k.room || killed.has(v.color)) {
      see(k.color, { k: 'killMissed', victim: a.target });
      continue;
    }
    v.alive = false;
    v.diedTurn = turn;
    v.reported = false;
    killed.add(v.color);
    k.lastKillTurn = turn;
    see(k.color, { k: 'kill', who: k.color, victim: v.color, room: k.room, me: true });
    see(v.color, { k: 'died', room: v.room });
    for (const { w, cam } of observers(k.room, k.color, v.color)) {
      see(w.color, { k: 'kill', who: k.color, victim: v.color, room: k.room, cam });
      rememberSuspect(w, k.color, turn, `saw ${k.color} take out ${v.color}`);
    }
  }

  // Screams carry to the rooms next door.
  const screamRooms = new Set(game.players.filter((p) => killed.has(p.color)).map((p) => p.room));
  const heard = new Map<Color, RoomId[]>();
  for (const r of screamRooms) {
    for (const w of alive) {
      if (!w.alive || w.room === r || !adjacent(r).includes(w.room)) continue;
      see(w.color, { k: 'scream', room: r });
      heard.set(w.color, [...(heard.get(w.color) ?? []), r]);
    }
  }

  // 3. Heals.
  for (const d of game.players) {
    const a = actions[d.color];
    if (a?.type !== 'heal' || !d.alive) continue; // the doctor may have been taken out first
    const v = player(game, a.target);
    if (v.alive || v.ejected || v.room !== d.room) {
      see(d.color, { k: 'healMissed', target: a.target });
      continue;
    }
    v.alive = true;
<<<<<<< HEAD
    v.foggy = true;
=======
>>>>>>> c80ba05baf2cb64e9e825f1742e1e714b2861c73
    see(d.color, { k: 'heal', who: d.color, target: v.color, room: d.room, me: true });
    see(v.color, { k: 'revived', room: v.room });
    for (const { w, cam } of observers(d.room, d.color, v.color)) {
      see(w.color, { k: 'heal', who: d.color, target: v.color, room: d.room, cam });
    }
  }

  // 4. Sabotage, then repairs.
  for (const k of game.players) {
    if (actions[k.color]?.type !== 'sabotage' || !k.alive || game.broken.length) continue;
    game.broken.push(k.room);
    game.brokenAt[k.room] = turn;
    see(k.color, { k: 'sabotage', who: k.color, room: k.room, me: true });
    for (const { w, cam } of observers(k.room, k.color)) {
      see(w.color, { k: 'sabotage', who: k.color, room: k.room, cam });
      rememberSuspect(w, k.color, turn, `saw ${k.color} sabotage ${roomName(k.room)}`);
    }
  }
  for (const p of game.players) {
    if (actions[p.color]?.type !== 'repair' || !p.alive || !game.broken.includes(p.room)) continue;
    game.broken = game.broken.filter((r) => r !== p.room);
    delete game.brokenAt[p.room];
    see(p.color, { k: 'repair', who: p.color, room: p.room, me: true });
    for (const { w, cam } of observers(p.room, p.color)) see(w.color, { k: 'repair', who: p.color, room: p.room, cam });
  }

  // 5. Tasks on the shared list. A room broken this turn spoils the work. Killers only pretend.
  for (const p of game.players) {
    const a = actions[p.color];
    if (a?.type !== 'task' || !p.alive) continue;
    const t = game.tasks[a.index];
    if (!t || t.room !== p.room) continue;
    if (game.broken.includes(p.room)) {
      see(p.color, { k: 'taskBlocked', name: t.name, room: p.room });
      continue;
    }
    // Onlookers just see someone working. A sharp person might check the list; computer players don't.
    for (const { w, cam } of observers(p.room, p.color)) see(w.color, { k: 'taskSeen', who: p.color, name: t.name, room: p.room, cam });
    if (p.role === 'killer') {
      see(p.color, { k: 'task', name: t.name, room: p.room, fake: true });
    } else if (!t.done) {
      t.done = true;
      see(p.color, { k: 'task', name: t.name, room: p.room });
    }
  }


  // 6. Moves. Only the living walk.
  const movers = game.players.filter((p) => p.alive && actions[p.color]?.type === 'move');
  for (const p of movers) {
    const { to } = actions[p.color] as Move;
    const from = p.room;
    see(p.color, { k: 'move', who: p.color, from, to, me: true });
    for (const w of watchers(from, p.color)) see(w.color, { k: 'leave', who: p.color, from, to });
    for (const w of watchers(to)) see(w.color, { k: 'arrive', who: p.color, from, to });
    for (const q of movers) {
      if (q === p) continue;
      const qa = actions[q.color] as Move;
      const qFrom = startRoom[q.color]!;
      if (qFrom === to && qa.to === from) see(p.color, { k: 'pass', who: q.color, from: qFrom, to: qa.to });
      else if (qFrom === from && qa.to === to) see(p.color, { k: 'with', who: q.color, from, to });
    }
  }
  for (const p of movers) p.room = (actions[p.color] as Move).to;

  // 7. Bots notice things for voting later.
  for (const b of game.players) {
    if (b.human || !b.alive || b.role === 'killer') continue;
    // Someone walking out of the room the scream came from.
    for (const r of heard.get(b.color) ?? []) {
      const fled = movers.find((q) => startRoom[q.color] === r && q !== b &&
        ((actions[q.color] as Move).to === b.room || (actions[q.color] as Move).to === startRoom[b.color]));
      if (fled) rememberSuspect(b, fled.color, turn, `saw ${fled.color} coming from ${roomName(r)} after a scream`);
    }
    if (!visibleIn(game, b.room).bodies.length) continue;
    // Someone leaving the room with a body as the bot walked in.
    if (actions[b.color]?.type === 'move') {
      const leaver = movers.find((q) => startRoom[q.color] === b.room && (actions[q.color] as Move).to === startRoom[b.color]);
      if (leaver) {
        rememberSuspect(b, leaver.color, turn, `saw ${leaver.color} leaving a room with a body`);
        continue;
      }
    }
    // Someone standing around a body and not helping.
    const loiterers = visibleIn(game, b.room, b.color).players;
    if (loiterers.length && b.suspect?.turn !== turn) {
      const c = pick(loiterers, rng);
      rememberSuspect(b, c, turn, `saw ${c} next to a body`);
    }
  }

  // Anyone who comes across a still-warm body they didn't see fall is told so.
  for (const p of game.players) {
    if (!p.alive) continue;
    const witnessed = new Set((events[p.color] ?? []).flatMap((e) => (e.k === 'kill' ? [e.victim] : [])));
    for (const [room, s] of Object.entries(sceneFor(game, p.color, turn).rooms)) {
      for (const v of s!.fresh ?? []) if (!witnessed.has(v)) see(p.color, { k: 'warmBody', victim: v, room: room as RoomId });
    }
  }

  // Wrap up: everyone gets a history entry for this turn.
  for (const p of game.players) {
    let list = events[p.color] ?? [];
    if (!list.length) list = p.alive ? [{ k: 'stay', room: p.room }] : [{ k: 'out' }];
    record(game, p.color, 'turn', list);
  }
  game.pending = {};
  game.turn += 1;
  game.news = [];

  if (checkWin(game)) return;

  // A bot that reported a body this turn.
  const caller = game.players.find((p) => p.alive && !p.human && actions[p.color]?.type === 'report');
  if (caller) startMeeting(game, caller.color, (actions[caller.color] as { body: Color }).body);
}

// ---------- Meetings ----------

function startMeeting(game: Game, calledBy: Color, body?: Color): void {
  if (body) player(game, body).reported = true;
  game.phase = 'meeting';
  game.pending = {};
  game.meeting = { calledBy, votes: {} };
  for (const p of game.players) {
    p.hidden = false;
    if (p.alive) p.room = MEETING_ROOM;
  }
  game.news = [{ k: 'meeting', who: calledBy, body }];
}

// Anyone who has been taken out, even if the doctor brought them back, sits out the votes.
export const canVote = (p: Player) => p.alive && !p.foggy;

export function voteOptions(game: Game): Vote[] {
  return [...game.players.filter((p) => p.alive).map((p) => p.color), 'skip'];
}

export function vote(game: Game, device: string, color: Color, choice: Vote, rng: Rng = Math.random): void {
  if (game.phase !== 'meeting' || !game.meeting) throw new GameError('There is no meeting right now.');
  const p = ownSeat(game, device, color);
  if (!canVote(p)) throw new GameError(p.alive ? `${color} is too foggy to vote.` : `${color} can't vote right now.`);
  if (!voteOptions(game).includes(choice)) throw new GameError("You can't vote for that.");
  game.meeting.votes[color] = choice;
  if (humansWaiting(game).length === 0) resolveMeeting(game, rng);
}

// Computer players vote the way people tend to: on what they saw themselves,
// nudged by the votes already on the table.
function botVote(game: Game, b: Player, rng: Rng, cast: Partial<Record<Color, Vote>>): Vote {
  const living = game.players.filter((p) => p.alive && p.color !== b.color);
  const votesFor = (c: Color) => Object.values(cast).filter((v) => v === c).length;

  if (b.role === 'killer') {
    // Go after whoever looks like the doctor.
    const doctor = doctorGuess(game.history[b.color] ?? [], b.color, game);
    if (doctor) return doctor;
    // Otherwise blend in: join the crowd on a crewmate if there is one.
    const crew = living.filter((p) => p.role !== 'killer').map((p) => p.color);
    const leader = [...crew].sort((x, y) => votesFor(y) - votesFor(x))[0];
    if (leader && votesFor(leader) > 0 && rng() < 0.7) return leader;
    return rng() < 0.4 ? 'skip' : pick(crew, rng);
  }

  const tally = new Map(susTally(findSus(game.history[b.color] ?? [], b.color)).map(([c, t]) => [c, t.score]));
  const weights: [Vote, number][] = living.map((p) => {
    let own = tally.get(p.color) ?? 0;
    if (b.suspect?.color === p.color) own += 2; // the most recent thing it saw counts extra
    // Votes already cast pull harder on someone this player already finds sus.
    const crowd = votesFor(p.color) * (own > 0 ? 1.5 : 0.75);
    return [p.color, own + crowd];
  });
  const best = Math.max(0, ...weights.map(([, w]) => w));
  if (best < 1) return rng() < 0.5 ? 'skip' : pick(living, rng).color;
  // Pick in proportion to how strongly it feels, with a little room to skip.
  const options: [Vote, number][] = [...weights.filter(([, w]) => w > 0).map(([c, w]): [Vote, number] => [c, w * w]), ['skip', 1]];
  let r = rng() * options.reduce((n, [, w]) => n + w, 0);
  for (const [c, w] of options) if ((r -= w) <= 0) return c;
  return 'skip';
}

export function resolveMeeting(game: Game, rng: Rng = Math.random): void {
  const m = game.meeting!;
  // Computer players vote one at a time, each seeing the ballots already cast.
<<<<<<< HEAD
  for (const b of shuffle(game.players.filter((p) => canVote(p) && !p.human), rng)) {
=======
  for (const b of shuffle(game.players.filter((p) => p.alive && !p.human), rng)) {
>>>>>>> c80ba05baf2cb64e9e825f1742e1e714b2861c73
    m.votes[b.color] = botVote(game, b, rng, m.votes);
  }
  const ballots = Object.entries(m.votes) as [Color, Vote][];
  const tally = new Map<Vote, number>();
  for (const v of Object.values(m.votes)) tally.set(v!, (tally.get(v!) ?? 0) + 1);
  const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const [top, second] = sorted;

  const news: GameEvent[] = [{ k: 'meeting', who: m.calledBy }, { k: 'votes', tally: sorted }, { k: 'ballots', ballots }];
  if (!top || top[0] === 'skip' || (second && second[1] === top[1])) {
    news.push({ k: 'noEject' });
  } else {
    const out = player(game, top[0] as Color);
    out.alive = false;
    out.ejected = true;
    news.push({ k: 'eject', who: out.color, killer: out.role === 'killer' });
    for (const p of game.players) if (p.suspect?.color === out.color) p.suspect = null;
  }

  game.meeting = null;
  game.phase = 'play';
  game.news = news.slice(1);
  for (const p of game.players) record(game, p.color, 'meeting', news);
  checkWin(game);
}

// ---------- Winning ----------

export function taskProgress(game: Game) {
  return { done: game.tasks.filter((t) => t.done).length, total: game.tasks.length };
}

// Turns left before each broken room costs the crew the game.
export function sabotageClocks(game: Game) {
  return game.broken.map((room) => ({
    room,
    roomName: roomName(room),
    turnsLeft: Math.max(0, (game.brokenAt?.[room] ?? game.turn) + SABOTAGE_TURNS - game.turn),
  }));
}

export function checkWin(game: Game): boolean {
  const overdue = game.phase !== 'lobby' ? sabotageClocks(game).find((c) => c.turnsLeft === 0) : undefined;
  const killers = game.players.filter((p) => p.alive && p.role === 'killer').length;
  const crew = game.players.filter((p) => p.alive && p.role !== 'killer').length;
  const { done, total } = taskProgress(game);
  if (killers === 0) {
    game.winner = 'crew';
    game.winReason = 'Both killers went out the airlock. The crew wins!';
  } else if (killers >= crew) {
    game.winner = 'killers';
    game.winReason = 'The killers now match the crew. The killers win!';
  } else if (overdue) {
    game.winner = 'killers';
    game.winReason = `${overdue.roomName} stayed broken for ${SABOTAGE_TURNS} turns and the ship fell apart. The killers win!`;
  } else if (total > 0 && done === total) {
    game.winner = 'crew';
    game.winReason = 'Every task is finished and the ship is saved. The crew wins!';
  }
  if (game.winner) {
    game.phase = 'over';
    game.meeting = null;
    return true;
  }
  return false;
}

// ---------- Views sent to phones ----------

export function viewFor(game: Game, device: string) {
  const over = game.phase === 'over';
  const mine = game.players.filter((p) => p.human && p.device === device);
  return {
    code: game.code,
    phase: game.phase,
    turn: game.turn,
    isHost: device === game.hostDevice,
    news: game.news,
    winner: game.winner,
    winReason: game.winReason,
    waitingOn: humansWaiting(game),
    progress: taskProgress(game),
    sabotage: sabotageClocks(game),
    roster: game.players.map((p) => ({
      color: p.color,
      name: p.name,
      human: p.human,
      mine: p.human && p.device === device,
      ejected: p.ejected,
      role: over ? p.role : null,
      alive: over ? p.alive : null,
    })),
    meeting: game.meeting && {
      calledBy: game.meeting.calledBy,
      voted: Object.keys(game.meeting.votes),
      ballots: Object.entries(game.meeting.votes) as [Color, Vote][],
      options: voteOptions(game),
    },
    seats: mine.map((p) => {
      const scene = sceneFor(game, p.color, game.phase === 'play' ? game.turn - 1 : -1);
      const cams = ROOM_BY_ID[p.room].cameras;
      return {
        color: p.color,
        name: p.name,
        role: p.role,
        partners: p.role === 'killer'
          ? game.players.filter((q) => q.role === 'killer' && q.color !== p.color).map((q) => q.color)
          : [],
        alive: p.alive,
        ejected: p.ejected,
        hidden: p.hidden,
        room: p.room,
        roomName: roomName(p.room),
        scene,
        here: scene.rooms[p.room] ?? { players: [], bodies: [] },
        camerasDark: Boolean(p.alive && cams && game.broken.includes(p.room)),
        cameras: Object.entries(scene.rooms)
          .filter(([r]) => r !== p.room)
          .map(([r, s]) => ({ room: r as RoomId, roomName: roomName(r as RoomId), ...s! })),
        history: game.history[p.color] ?? [],
        tasks: game.tasks,
        options: optionsFor(game, p.color),
        submitted: game.pending[p.color] ? describeAction(game.pending[p.color]!) : null,
        vote: game.meeting?.votes[p.color] ?? null,
        canVote: canVote(p),
        foggy: Boolean(p.foggy),
        meetingsLeft: p.meetingsLeft,
      };
    }),
  };
}

export type GameView = ReturnType<typeof viewFor>;
export type SeatView = GameView['seats'][number];
