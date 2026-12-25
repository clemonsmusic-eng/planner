import type { Floor, Point, Drawing } from './plan';

export interface Background extends Point {
  url: string;
  width: number;
  height: number;
}

export function inches(cm: number): string {
  return cm > 0 ? Number((cm / 2.54).toFixed(1)) + '″' : '—';
}

export function bounds(points: Point[]) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { x, y, width: right - x, height: bottom - y };
}

// Sample the arc for both drawing and fitting it into the viewport.
function wallPoints({ start, end, arc }: Extract<Drawing, { kind: 'wall' }>): Point[] {
  if (Math.abs(arc) < 0.001 || Math.abs(arc) >= Math.PI * 2) return [start, end];
  const ratio = 0.5 / Math.tan(arc / 2);
  const cx = (start.x + end.x) / 2 - (end.y - start.y) * ratio;
  const cy = (start.y + end.y) / 2 + (end.x - start.x) * ratio;
  const radius = Math.hypot(start.x - cx, start.y - cy);
  const first = Math.atan2(start.y - cy, start.x - cx);
  const steps = Math.ceil(Math.abs(arc) * 16);
  return Array.from({ length: steps + 1 }, (_, i) => ({
    x: cx + radius * Math.cos(first + i * arc / steps),
    y: cy + radius * Math.sin(first + i * arc / steps),
  }));
}

export function layout(floor: Floor, background?: Background) {
  const corners: Point[] = [];
  function box(x: number, y: number, width: number, height: number) {
    corners.push({ x, y }, { x: x + width, y: y + height });
  }
  if (background) box(background.x, background.y, background.width, background.height);
  const drawings = floor.drawings.map(d => {
    switch (d.kind) {
      case 'wall': {
        const points = wallPoints(d);
        const rect = bounds(points);
        box(rect.x - d.thickness / 2, rect.y - d.thickness / 2, rect.width + d.thickness, rect.height + d.thickness);
        return { ...d, points };
      }
      case 'room':
      case 'polyline':
        for (const p of d.points) corners.push(p);
        return d;
      case 'dimensionLine': {
        const dx = d.end.x - d.start.x;
        const dy = d.end.y - d.start.y;
        const length = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        for (const p of [d.start, d.end]) {
          corners.push(p, { x: p.x - d.offset * Math.sin(angle), y: p.y + d.offset * Math.cos(angle) });
        }
        return { ...d, angle, length };
      }
      case 'label':
        box(d.point.x - d.text.length * 5, d.point.y - 20, d.text.length * 10, 30);
        return d;
    }
  });
  for (const p of floor.pieces) {
    const c = Math.abs(Math.cos(p.angle)), s = Math.abs(Math.sin(p.angle));
    const width = p.planWidth * c + p.planDepth * s;
    const height = p.planDepth * c + p.planWidth * s;
    box(p.x - width / 2, p.y - height / 2, width, height);
  }
  if (!corners.length) return null;
  const rect = bounds(corners);
  const padding = Math.max(28, Math.max(rect.width, rect.height) * 0.06);
  return {
    drawings,
    x: rect.x - padding, y: rect.y - padding,
    width: rect.width + padding * 2, height: rect.height + padding * 2,
  };
}
