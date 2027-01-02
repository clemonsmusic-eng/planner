import { bounds, inches } from './geometry';
import type { Drawing, Floor, Piece, Point } from './plan';
import type { PlanEntry } from '../finalInventory';

type Room = Extract<Drawing, { kind: 'room' }>;
type Placement = NonNullable<PlanEntry['placement']>;

// All native coordinates are in centimetres. Keep furniture flush to a wall
// from being flagged because of roundoff in sin/cos or serialized floats.
const epsilon = 0.01;

function inside(points: Point[], point: Point) {
  let result = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    const dx = b.x - a.x, dy = b.y - a.y;
    const projection = (point.x - a.x) * dx + (point.y - a.y) * dy;
    const t = Math.max(0, Math.min(1, projection / (dx * dx + dy * dy || 1)));
    if (Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t)) <= epsilon) return true;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < dx * (point.y - a.y) / dy + a.x) result = !result;
  }
  return result;
}

// Check each edge of the room in the piece's local coordinates. Testing
// just the corners of a sofa misses a notch that cuts through its middle.
function entersFootprint(a: Point, b: Point, w: number, d: number) {
  let start = 0, end = 1;
  for (const axis of ['x', 'y'] as const) {
    const radius = (axis === 'x' ? w : d) / 2 - epsilon;
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-10) {
      if (Math.abs(a[axis]) >= radius) return false;
    } else {
      const left = (-radius - a[axis]) / delta, right = (radius - a[axis]) / delta;
      start = Math.max(start, Math.min(left, right));
      end = Math.min(end, Math.max(left, right));
      if (end <= start) return false;
    }
  }
  return true;
}

function spansWall(piece: Piece, room: Room) {
  const c = Math.cos(piece.angle), s = Math.sin(piece.angle);
  const local = room.points.map(p => {
    const x = p.x - piece.x, y = p.y - piece.y;
    return { x: x * c + y * s, y: y * c - x * s };
  });
  return local.some((a,i) => entersFootprint(a,local[(i + 1) % local.length],piece.planWidth,piece.planDepth));
}

export function roomInspector(floor: Floor) {
  const rooms = floor.drawings.filter((d): d is Room => d.kind === 'room').map(room => ({
    room, box:bounds(room.points),
  })).filter(({box}) => box.width > 0 && box.height > 0);
  return (piece: Piece): Placement => {
    if (!rooms.length || piece.positionKnown === false) return { status:'unknown' };
    const containing = rooms.filter(({room,box}) =>
      piece.x >= box.x - epsilon && piece.x <= box.x + box.width + epsilon &&
      piece.y >= box.y - epsilon && piece.y <= box.y + box.height + epsilon &&
      inside(room.points, piece));
    if (!containing.length) return { status:'outside' };
    const measured = piece.width > 0 && piece.depth > 0;
    // Overlapping room polygons can occur in an open concept plan.
    const fits = measured && containing.find(({room}) => !spansWall(piece,room));
    const { room, box } = fits || containing[0];
    return {
      room: room.name || 'Unnamed room',
      width: inches(box.width), depth: inches(box.height),
      status: !measured ? 'unknown' : fits ? 'inside' : 'crosses',
    };
  };
}
