// What a single player saw happen. Used for the history transcript and the map replay.
import { roomName, type Color, type RoomId } from './map.ts';

export type GameEvent =
  | { k: 'start' }
  | { k: 'move'; who: Color; from: RoomId; to: RoomId; me?: boolean }
  | { k: 'leave'; who: Color; from: RoomId; to: RoomId }
  | { k: 'arrive'; who: Color; from: RoomId; to: RoomId }
  | { k: 'pass'; who: Color; from: RoomId; to: RoomId }
  | { k: 'with'; who: Color; from: RoomId; to: RoomId }
  | { k: 'kill'; who: Color; victim: Color; room: RoomId; me?: boolean; cam?: boolean }
  | { k: 'killMissed'; victim: Color }
  | { k: 'died'; room: RoomId }
  | { k: 'heal'; who: Color; target: Color; room: RoomId; me?: boolean; cam?: boolean }
  | { k: 'healMissed'; target: Color }
  | { k: 'revived'; room: RoomId }
  | { k: 'task'; name: string; room: RoomId; fake?: boolean }
  | { k: 'taskSeen'; who: Color; name: string; room: RoomId; cam?: boolean }
  | { k: 'taskBlocked'; name: string; room: RoomId }
  | { k: 'sabotage'; who: Color; room: RoomId; me?: boolean; cam?: boolean }
  | { k: 'repair'; who: Color; room: RoomId; me?: boolean; cam?: boolean }
  | { k: 'scream'; room: RoomId }
  | { k: 'warmBody'; victim: Color; room: RoomId }
  | { k: 'hide'; room: RoomId; again?: boolean }
  | { k: 'unhide'; room: RoomId }
  | { k: 'hideSeen'; who: Color; room: RoomId; cam?: boolean }
  | { k: 'unhideSeen'; who: Color; room: RoomId; cam?: boolean }
  | { k: 'stay'; room: RoomId }
  | { k: 'out' }
  | { k: 'meeting'; who: Color; body?: Color }
  | { k: 'votes'; tally: [string, number][] }
  | { k: 'ballots'; ballots: [Color, Color | 'skip'][] }
  | { k: 'eject'; who: Color; killer: boolean }
  | { k: 'noEject' };

export interface RoomSight { players: Color[]; bodies: Color[]; fresh?: Color[] } // fresh = still-warm bodies

// Everything a player could see at one moment.
export interface Scene {
  me: RoomId;
  alive: boolean;
  rooms: Partial<Record<RoomId, RoomSight>>;
  broken: RoomId[];
}

export interface HistoryEntry {
  turn: number;
  kind: 'start' | 'turn' | 'meeting';
  events: GameEvent[];
  end: Scene;
}

export type Part = string | { color: Color; dead?: boolean };

// Turn an event into text with colored dots. `dead` puts an X over a dot.
export function describe(e: GameEvent): Part[] {
  const parts = describeBase(e);
  if ('cam' in e && e.cam && 'room' in e) return [`On the ${roomName(e.room)} camera: `, ...parts];
  return parts;
}

function describeBase(e: GameEvent): Part[] {
  const c = (color: Color, dead = false): Part => ({ color, dead });
  const r = roomName;
  switch (e.k) {
    case 'start': return ['The ship launched. Everyone started in the Cafeteria.'];
    case 'move': return e.me
      ? [`You walked from ${r(e.from)} to ${r(e.to)}.`]
      : [c(e.who), ` walked from ${r(e.from)} to ${r(e.to)}.`];
    case 'leave': return [c(e.who), ` left toward ${r(e.to)}.`];
    case 'arrive': return [c(e.who), ` arrived from ${r(e.from)}.`];
    case 'pass': return ['In the hallway you passed ', c(e.who), ', heading the other way.'];
    case 'with': return [c(e.who), ' walked the hallway with you.'];
    case 'kill': return e.me
      ? ['You took out ', c(e.victim, true), '.']
      : ['You saw ', c(e.who), ' take out ', c(e.victim, true), '!'];
    case 'killMissed': return ['You went for ', c(e.victim), ', but they slipped away.'];
    case 'died': return ["Someone got you! You're out unless the doctor finds your body."];
    case 'heal': return e.me
      ? ['You revived ', c(e.target), '!']
      : ['You saw ', c(e.who), ' revive ', c(e.target), '.'];
    case 'healMissed': return ["You couldn't reach ", c(e.target, true), ' in time.'];
<<<<<<< HEAD
    case 'revived': return [`The doctor brought you back! You woke up in ${r(e.room)}, but your memory is foggy. You can keep working, but you can't vote for the rest of the game.`];
=======
    case 'revived': return [`The doctor brought you back! You woke up in ${r(e.room)}.`];
>>>>>>> c80ba05baf2cb64e9e825f1742e1e714b2861c73
    case 'task': return [e.fake ? `You pretended to work on: ${e.name}.` : `You finished: ${e.name}.`];
    case 'taskSeen': return [c(e.who), ` worked on ${e.name}.`];
    case 'taskBlocked': return [`${r(e.room)} was broken, so you couldn't finish: ${e.name}.`];
    case 'sabotage': return e.me
      ? [`You sabotaged ${r(e.room)}.`]
      : ['You saw ', c(e.who), ` sabotage ${r(e.room)}!`];
    case 'repair': return e.me
      ? [`You repaired ${r(e.room)}.`]
      : [c(e.who), ` repaired ${r(e.room)}.`];
    case 'scream': return [`You heard a scream from ${r(e.room)}!`];
    case 'warmBody': return ['You found ', c(e.victim, true), `'s body in ${r(e.room)}. It's still warm!`];
    case 'hide': return [e.again ? `You stayed hidden in ${r(e.room)}.` : `You slipped into a hiding spot in ${r(e.room)}.`];
    case 'unhide': return [`You came out of hiding in ${r(e.room)}.`];
    case 'hideSeen': return ['You saw ', c(e.who), ` duck into a hiding spot in ${r(e.room)}!`];
    case 'unhideSeen': return ['You saw ', c(e.who), ` climb out of a hiding spot in ${r(e.room)}!`];
    case 'stay': return [`You stayed in ${r(e.room)}.`];
    case 'out': return ['You are out. Keep your eyes on the ship and your lips sealed.'];
    case 'meeting': return e.body
      ? [c(e.who), ' reported ', c(e.body, true), "'s body! Everyone rushed to the Cafeteria."]
      : [c(e.who), ' called an emergency meeting! Everyone rushed to the Cafeteria.'];
    case 'votes': return [`Votes: ${e.tally.map(([v, n]) => `${v === 'skip' ? 'Skip' : v} ${n}`).join(', ')}.`];
    case 'ballots': return ['Who voted for whom. ', ...ballotParts(e.ballots)];
    case 'eject': return [c(e.who, true), ` was sent out the airlock. ${e.who} ${e.killer ? 'WAS a killer!' : 'was not a killer.'}`];
    case 'noEject': return ['No one was sent out the airlock.'];
  }
}

// "Teal: Blue, Red. Skip: Green." Grouped by who got the votes, most votes first.
export function ballotParts(ballots: [Color, Color | 'skip'][]): Part[] {
  const groups = new Map<Color | 'skip', Color[]>();
  for (const [voter, target] of ballots) groups.set(target, [...(groups.get(target) ?? []), voter]);
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  return sorted.flatMap(([target, voters], i): Part[] => [
    ...(i ? [' '] : []),
    target === 'skip' ? 'Skip' : { color: target },
    ': ',
    ...voters.flatMap((v, j): Part[] => [...(j ? [', '] : []), { color: v }]),
    '.',
  ]);
}

export function plainText(e: GameEvent): string {
  return describe(e).map((p) => (typeof p === 'string' ? p : p.color)).join('');
}
