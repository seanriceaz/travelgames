// Pure game engine. No I/O here, so it can be tested and run anywhere.
import {
  ROOMS, ROOM_BY_ID, COLORS, MEETING_ROOM, adjacent, roomName,
  type Color, type RoomId,
} from './map.ts';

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
  tasks: Task[];
  meetingsLeft: number;
  lastKillTurn: number;
  suspect: Suspicion | null;
}

export type Action =
  | { type: 'move'; to: RoomId }
  | { type: 'task'; index: number }
  | { type: 'kill'; target: Color }
  | { type: 'heal'; target: Color }
  | { type: 'hide' }
  | { type: 'wait' }
  | { type: 'meeting' };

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
  reports: Partial<Record<Color, string[]>>;
  news: string[];
  meeting: Meeting | null;
  winner: 'crew' | 'killers' | null;
  winReason: string;
}

export const TASKS_PER_PLAYER = 3;
export const MEETINGS_PER_PLAYER = 1;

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
      tasks: [],
      meetingsLeft: MEETINGS_PER_PLAYER,
      lastKillTurn: -10,
      suspect: null,
    })),
    pending: {},
    reports: {},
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
    // Tasks from different rooms so people have to roam the ship.
    const picked: Task[] = [];
    for (const t of shuffle(allTasks, rng)) {
      if (picked.length >= TASKS_PER_PLAYER) break;
      if (picked.some((x) => x.room === t.room)) continue;
      picked.push({ ...t, done: false });
    }
    p.tasks = picked;
  });

  game.phase = 'play';
  game.turn = 1;
  game.news = ['The ship has launched. Somewhere aboard, two killers are hiding among the crew.'];
  for (const p of game.players) game.reports[p.color] = ['Everyone starts in the Cafeteria.'];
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

export interface Option { label: string; action: Action; kind: string }

export function optionsFor(game: Game, color: Color): Option[] {
  const p = player(game, color);
  if (game.phase !== 'play' || !p.alive) return [];
  const opts: Option[] = [];
  const here = visibleIn(game, p.room, p.color);

  if (p.role === 'killer' && p.lastKillTurn < game.turn - 1) {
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
  p.tasks.forEach((t, index) => {
    if (t.room === p.room && !t.done) {
      opts.push({ label: `Do task: ${t.name}`, action: { type: 'task', index }, kind: 'task' });
    }
  });
  for (const to of adjacent(p.room)) {
    opts.push({ label: `Walk to ${roomName(to)}`, action: { type: 'move', to }, kind: 'move' });
  }
  opts.push({ label: `Hide in ${roomName(p.room)}`, action: { type: 'hide' }, kind: 'hide' });
  opts.push({
    label: ROOM_BY_ID[p.room].cameras ? 'Stay and watch the cameras' : 'Stay put and look around',
    action: { type: 'wait' }, kind: 'wait',
  });
  if (p.meetingsLeft > 0) {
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
    case 'hide': return 'Hide';
    case 'wait': return 'Stay put';
    case 'meeting': return 'Call a meeting';
  }
}

// ---------- Turns ----------

export function humansWaiting(game: Game): Color[] {
  if (game.phase === 'play') {
    return game.players.filter((p) => p.human && p.alive && !game.pending[p.color]).map((p) => p.color);
  }
  if (game.phase === 'meeting' && game.meeting) {
    return game.players.filter((p) => p.human && p.alive && !game.meeting!.votes[p.color]).map((p) => p.color);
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

  const kills = of('kill');
  if (kills.length) {
    // Killers are bolder when nobody else is watching.
    const alone = here.players.length === 1;
    if (rng() < (alone ? 0.7 : 0.05)) return pick(kills, rng).action;
  }
  const heals = of('heal');
  if (heals.length && rng() < 0.85) return pick(heals, rng).action;
  if (here.bodies.length && of('meeting').length && p.role !== 'killer' && rng() < 0.4) {
    return { type: 'meeting' };
  }
  const tasks = of('task');
  if (tasks.length && rng() < 0.6) return pick(tasks, rng).action;

  const moves = of('move');
  const r = rng();
  if (r < 0.7) {
    // Half the time, head toward a room with an unfinished task.
    const wanted = new Set(p.tasks.filter((t) => !t.done).map((t) => t.room));
    const toward = moves.filter((m) => m.action.type === 'move' && wanted.has(m.action.to));
    if (toward.length && rng() < 0.5) return pick(toward, rng).action;
    return pick(moves, rng).action;
  }
  if (r < 0.8) return { type: 'hide' };
  return { type: 'wait' };
}

function rememberSuspect(p: Player, color: Color, turn: number, why: string) {
  if (color === p.color) return;
  p.suspect = { color, turn, why };
}

export function resolveTurn(game: Game, rng: Rng = Math.random): void {
  const turn = game.turn;
  const alive = game.players.filter((p) => p.alive);

  // Bots choose now, looking at the same world the humans saw.
  const actions: Partial<Record<Color, Action>> = { ...game.pending };
  for (const p of alive) {
    if (!p.human) actions[p.color] = botAction(game, p, rng);
  }

  const reports: Record<string, string[]> = {};
  const say = (c: Color, line: string) => (reports[c] ??= []).push(line);
  const startRoom: Partial<Record<Color, RoomId>> = {};
  for (const p of game.players) startRoom[p.color] = p.room;

  // 1. Hiding takes effect right away.
  for (const p of game.players) p.hidden = false;
  for (const p of alive) {
    if (actions[p.color]?.type === 'hide') {
      p.hidden = true;
      say(p.color, `You hid in ${roomName(p.room)}.`);
    }
  }

  // People who stay in a room for the turn see what happens in it.
  const stayers = (room: RoomId) => alive.filter((p) => p.room === room && actions[p.color]?.type !== 'move');

  // 2. Kills.
  const killed = new Set<Color>();
  const killerOf: Partial<Record<Color, Color>> = {};
  for (const k of alive) {
    const a = actions[k.color];
    if (a?.type !== 'kill') continue;
    const v = player(game, a.target);
    if (!v.alive || v.hidden || v.room !== k.room || killed.has(v.color)) {
      say(k.color, `You looked for ${a.target}, but they slipped away.`);
      continue;
    }
    v.alive = false;
    killed.add(v.color);
    killerOf[v.color] = k.color;
    k.lastKillTurn = turn;
    say(k.color, `You took out ${v.color}.`);
    say(v.color, "Someone got you! You're out unless the doctor finds your body.");
    for (const w of stayers(k.room)) {
      if (w.color === k.color || w.color === v.color || !w.alive) continue;
      say(w.color, `You saw ${k.color} take out ${v.color}!`);
      rememberSuspect(w, k.color, turn, `saw ${k.color} take out ${v.color}`);
    }
  }

  // 3. Heals.
  for (const d of game.players) {
    const a = actions[d.color];
    if (a?.type !== 'heal') continue;
    if (!d.alive) continue; // the doctor was taken out first
    const v = player(game, a.target);
    if (v.alive || v.ejected || v.room !== d.room) {
      say(d.color, `You couldn't reach ${a.target} in time.`);
      continue;
    }
    v.alive = true;
    say(d.color, `You revived ${v.color}!`);
    say(v.color, `The doctor brought you back! You wake up in ${roomName(v.room)}.`);
    for (const w of stayers(d.room)) {
      if (w.color === d.color || w.color === v.color || !w.alive) continue;
      say(w.color, `You saw ${d.color} revive ${v.color}.`);
    }
  }

  // 4. Tasks.
  for (const p of game.players) {
    const a = actions[p.color];
    if (a?.type !== 'task' || !p.alive) continue;
    const t = p.tasks[a.index];
    if (t && t.room === p.room && !t.done) {
      t.done = true;
      say(p.color, `You finished: ${t.name}.`);
    }
  }

  // 5. Moves. Only the living walk.
  const movers = game.players.filter((p) => p.alive && actions[p.color]?.type === 'move');
  for (const p of movers) {
    const a = actions[p.color] as { type: 'move'; to: RoomId };
    const from = p.room;
    // Watchers in the room you leave and the room you enter.
    for (const w of stayers(from)) {
      if (w.color !== p.color && w.alive) say(w.color, `${p.color} left toward ${roomName(a.to)}.`);
    }
    for (const w of stayers(a.to)) {
      if (w.alive) say(w.color, `${p.color} arrived from ${roomName(from)}.`);
    }
    say(p.color, `You walked from ${roomName(from)} to ${roomName(a.to)}.`);
  }
  for (const p of movers) {
    const a = actions[p.color] as { type: 'move'; to: RoomId };
    for (const q of movers) {
      if (q === p) continue;
      const qa = actions[q.color] as { type: 'move'; to: RoomId };
      const qFrom = startRoom[q.color]!;
      if (qFrom === a.to && qa.to === p.room) {
        say(p.color, `In the hallway you passed ${q.color}, heading the other way.`);
      } else if (qFrom === p.room && qa.to === a.to) {
        say(p.color, `${q.color} walked the hallway with you.`);
      }
    }
  }
  for (const p of movers) p.room = (actions[p.color] as { type: 'move'; to: RoomId }).to;

  // 6. Bots notice things for voting later.
  for (const b of game.players) {
    if (b.human || !b.alive || b.role === 'killer') continue;
    const bodiesHere = visibleIn(game, b.room).bodies;
    if (!bodiesHere.length) continue;
    // Someone leaving the room with a body as the bot walked in.
    const a = actions[b.color];
    if (a?.type === 'move') {
      const leaver = movers.find((q) => {
        const qa = actions[q.color] as { type: 'move'; to: RoomId };
        return startRoom[q.color] === b.room && qa.to === startRoom[b.color];
      });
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

  // Wrap up.
  for (const p of game.players) {
    if (p.alive || killed.has(p.color)) {
      if (!reports[p.color]?.length) say(p.color, `You stayed in ${roomName(p.room)}.`);
    }
  }
  for (const p of game.players) {
    if (reports[p.color]) game.reports[p.color] = reports[p.color];
    else if (!p.alive) game.reports[p.color] = ['You are out. Keep your eyes on the ship and your lips sealed.'];
  }
  game.pending = {};
  game.turn += 1;
  game.news = [];

  if (checkWin(game)) return;

  // A bot that called a meeting this turn.
  const caller = game.players.find((p) => p.alive && !p.human && actions[p.color]?.type === 'meeting');
  if (caller) {
    caller.meetingsLeft -= 1;
    startMeeting(game, caller.color);
  }
}

// ---------- Meetings ----------

function startMeeting(game: Game, calledBy: Color): void {
  game.phase = 'meeting';
  game.pending = {};
  game.meeting = { calledBy, votes: {} };
  for (const p of game.players) {
    p.hidden = false;
    if (p.alive) p.room = MEETING_ROOM;
  }
  game.news = [`${calledBy} called an emergency meeting! Everyone rushes to the Cafeteria.`];
}

export function voteOptions(game: Game): Vote[] {
  return [...game.players.filter((p) => p.alive).map((p) => p.color), 'skip'];
}

export function vote(game: Game, device: string, color: Color, choice: Vote, rng: Rng = Math.random): void {
  if (game.phase !== 'meeting' || !game.meeting) throw new GameError('There is no meeting right now.');
  const p = ownSeat(game, device, color);
  if (!p.alive) throw new GameError(`${color} can't vote right now.`);
  if (!voteOptions(game).includes(choice)) throw new GameError("You can't vote for that.");
  game.meeting.votes[color] = choice;
  if (humansWaiting(game).length === 0) resolveMeeting(game, rng);
}

function botVote(game: Game, b: Player, rng: Rng): Vote {
  const living = game.players.filter((p) => p.alive && p.color !== b.color);
  if (b.role === 'killer') {
    const crew = living.filter((p) => p.role !== 'killer').map((p) => p.color);
    return rng() < 0.2 ? 'skip' : pick(crew, rng);
  }
  if (b.suspect && player(game, b.suspect.color).alive) return b.suspect.color;
  const choices: Vote[] = [...living.map((p) => p.color), 'skip'];
  return pick(choices, rng);
}

export function resolveMeeting(game: Game, rng: Rng = Math.random): void {
  const m = game.meeting!;
  for (const b of game.players) {
    if (b.alive && !b.human) m.votes[b.color] = botVote(game, b, rng);
  }
  const tally = new Map<Vote, number>();
  for (const v of Object.values(m.votes)) tally.set(v!, (tally.get(v!) ?? 0) + 1);
  const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const [top, second] = sorted;
  const tallyLine = sorted.map(([v, n]) => `${v === 'skip' ? 'Skip' : v}: ${n}`).join(', ');

  const news = [`Votes: ${tallyLine}.`];
  if (!top || top[0] === 'skip' || (second && second[1] === top[1])) {
    news.push('No one was sent out the airlock.');
  } else {
    const out = player(game, top[0] as Color);
    out.alive = false;
    out.ejected = true;
    news.push(
      `${out.color} was sent out the airlock. ${out.color} ${out.role === 'killer' ? 'WAS a killer!' : 'was not a killer.'}`,
    );
    for (const p of game.players) if (p.suspect?.color === out.color) p.suspect = null;
  }

  game.meeting = null;
  game.phase = 'play';
  game.news = news;
  for (const p of game.players) {
    game.reports[p.color] = p.alive
      ? ['The meeting is over. Everyone is in the Cafeteria.']
      : [p.ejected ? 'You were sent out the airlock. Thanks for playing!' : 'You are out. Keep your eyes on the ship and your lips sealed.'];
  }
  checkWin(game);
}

// ---------- Winning ----------

export function taskProgress(game: Game) {
  const workers = game.players.filter((p) => p.role !== 'killer' && p.alive);
  const total = workers.reduce((n, p) => n + p.tasks.length, 0);
  const done = workers.reduce((n, p) => n + p.tasks.filter((t) => t.done).length, 0);
  return { done, total };
}

export function checkWin(game: Game): boolean {
  const killers = game.players.filter((p) => p.alive && p.role === 'killer').length;
  const crew = game.players.filter((p) => p.alive && p.role !== 'killer').length;
  const { done, total } = taskProgress(game);
  if (killers === 0) {
    game.winner = 'crew';
    game.winReason = 'Both killers went out the airlock. The crew wins!';
  } else if (killers >= crew) {
    game.winner = 'killers';
    game.winReason = 'The killers now match the crew. The killers win!';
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
      options: voteOptions(game),
    },
    seats: mine.map((p) => {
      const here = visibleIn(game, p.room, p.color);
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
        here,
        cameras: p.alive && cams
          ? cams.map((r) => ({ room: r, roomName: roomName(r), ...visibleIn(game, r) }))
          : [],
        report: game.reports[p.color] ?? [],
        tasks: p.tasks,
        options: optionsFor(game, p.color),
        submitted: game.pending[p.color] ? describeAction(game.pending[p.color]!) : null,
        vote: game.meeting?.votes[p.color] ?? null,
        meetingsLeft: p.meetingsLeft,
      };
    }),
  };
}

export type GameView = ReturnType<typeof viewFor>;
export type SeatView = GameView['seats'][number];
