// The ship: a 3x3 grid of rooms. Hallways connect rooms that share an edge.

export type RoomId =
  | 'medbay' | 'bridge' | 'navigation'
  | 'security' | 'cafeteria' | 'greenhouse'
  | 'engines' | 'storage' | 'reactor';

export interface Room {
  id: RoomId;
  name: string;
  x: number; // grid column
  y: number; // grid row
  tasks: string[];
  cameras?: RoomId[]; // rooms visible from this room's camera station
  hide?: boolean; // has a hiding spot (killers only)
}

export const ROOMS: Room[] = [
  { id: 'medbay', name: 'Medbay', x: 0, y: 0, tasks: ['Run a body scan', 'Restock the bandages'], hide: true },
  { id: 'bridge', name: 'Bridge', x: 1, y: 0, tasks: ['Chart a course', 'Tune the radio'], cameras: ['medbay', 'navigation', 'greenhouse'] },
  { id: 'navigation', name: 'Navigation', x: 2, y: 0, tasks: ['Align the star map', 'Polish the telescope'], hide: true },
  { id: 'security', name: 'Security', x: 0, y: 1, tasks: ['Rewind the tapes', 'Swap camera batteries'], cameras: ['engines', 'storage', 'reactor'] },
  { id: 'cafeteria', name: 'Cafeteria', x: 1, y: 1, tasks: ['Empty the trash', 'Wipe the tables'] },
  { id: 'greenhouse', name: 'Greenhouse', x: 2, y: 1, tasks: ['Water the space beans', 'Prune the moon ferns'] },
  { id: 'engines', name: 'Engine Room', x: 0, y: 2, tasks: ['Refuel the engine', 'Tighten the bolts'], hide: true },
  { id: 'storage', name: 'Storage', x: 1, y: 2, tasks: ['Sort the crates', 'Count the snacks'] },
  { id: 'reactor', name: 'Reactor', x: 2, y: 2, tasks: ['Balance the reactor', 'Reset the coolant'], hide: true },
];

export const MEETING_ROOM: RoomId = 'cafeteria';

export const ROOM_BY_ID: Record<RoomId, Room> = Object.fromEntries(
  ROOMS.map((r) => [r.id, r]),
) as Record<RoomId, Room>;

export function roomName(id: RoomId): string {
  return ROOM_BY_ID[id].name;
}

export function adjacent(id: RoomId): RoomId[] {
  const r = ROOM_BY_ID[id];
  return ROOMS.filter((o) => Math.abs(o.x - r.x) + Math.abs(o.y - r.y) === 1).map((o) => o.id);
}

// The next room to walk to on a shortest path toward any of `targets`, or null if already there.
export function stepToward(from: RoomId, targets: RoomId[]): RoomId | null {
  if (!targets.length || targets.includes(from)) return null;
  const prev = new Map<RoomId, RoomId>();
  const queue: RoomId[] = [from];
  const seen = new Set<RoomId>([from]);
  while (queue.length) {
    const r = queue.shift()!;
    if (targets.includes(r)) {
      let step = r;
      while (prev.get(step) !== from) step = prev.get(step)!;
      return step;
    }
    for (const n of adjacent(r)) {
      if (!seen.has(n)) { seen.add(n); prev.set(n, r); queue.push(n); }
    }
  }
  return null;
}

export const COLORS = [
  'Red', 'Blue', 'Green', 'Yellow', 'Orange',
  'Purple', 'Pink', 'Teal', 'White', 'Brown',
] as const;
export type Color = (typeof COLORS)[number];

export const COLOR_HEX: Record<Color, string> = {
  Red: '#e5484d',
  Blue: '#3e63dd',
  Green: '#30a46c',
  Yellow: '#f5d90a',
  Orange: '#f76808',
  Purple: '#8e4ec6',
  Pink: '#e93d82',
  Teal: '#12a594',
  White: '#f1f1f1',
  Brown: '#8d5a3b',
};
