'use client';
import { ROOMS, ROOM_BY_ID, adjacent, COLOR_HEX, type Color, type RoomId } from '@/lib/map';

const W = 110, H = 70, GAP = 30;
const px = (x: number) => x * (W + GAP) + 5;
const py = (y: number) => y * (H + GAP) + 5;

export default function ShipMap({
  here, color, onMove, canMove, taskRooms,
}: {
  here: RoomId;
  color: Color;
  canMove: boolean;
  onMove: (to: RoomId) => void;
  taskRooms: RoomId[];
}) {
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
        const isNext = canMove && next.has(r.id);
        return (
          <g key={r.id} className={`room ${isHere ? 'here' : ''} ${isNext ? 'next' : ''}`}
            onClick={isNext ? () => onMove(r.id) : undefined}>
            <rect x={px(r.x)} y={py(r.y)} width={W} height={H} rx={12} />
            <text x={px(r.x) + W / 2} y={py(r.y) + 28} textAnchor="middle">{r.name}</text>
            {r.cameras && <text x={px(r.x) + W / 2} y={py(r.y) + 48} textAnchor="middle" className="small">cameras</text>}
            {taskRooms.includes(r.id) && <circle cx={px(r.x) + W - 12} cy={py(r.y) + 12} r={5} className="taskdot" />}
            {isHere && <circle cx={px(r.x) + 14} cy={py(r.y) + 14} r={8} fill={COLOR_HEX[color]} stroke="#000" />}
          </g>
        );
      })}
    </svg>
  );
}
