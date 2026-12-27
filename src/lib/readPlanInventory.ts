import type { ProjectFile } from '../types';
import { isNativePlan, type PlanEntry } from './finalInventory';
import { readPlan } from './sweetHome/archive';
import { floorFurniture, type Plan, type Point } from './sweetHome/plan';
import { inches } from './sweetHome/geometry';
import { readPdfInventory } from './pdfInventory';

function inside(room: Point[], point: Point) {
  let result = false;
  for (let i = 0, j = room.length - 1; i < room.length; j = i++) {
    const a = room[i], b = room[j];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}

const dimension = (cm: number) => cm > 0 ? inches(cm).replace('″', '') : '';

export function planEntries(plan: Plan): PlanEntry[] {
  return plan.floors.flatMap(floor => {
    const rooms = floor.drawings.filter(d => d.kind === 'room' && d.name);
    return floorFurniture(floor).map(piece => {
      const room = rooms.find(d => d.kind === 'room' && inside(d.points, piece));
      return {
        key: piece.sourceId, item: piece.name, light: piece.light,
        width: dimension(piece.width), depth: dimension(piece.depth), height: dimension(piece.height),
        destination: room?.kind === 'room' ? room.name : plan.floors.length > 1 ? floor.name : '',
      };
    });
  });
}

export async function readPlanInventory(file: ProjectFile, blob: Blob) {
  const entries = isNativePlan(file) ? planEntries(await readPlan(blob)) : await readPdfInventory(blob);
  if (!entries.length) {
    throw new Error(isNativePlan(file)
      ? 'This plan contains no visible furniture. Choose a different plan or enter items manually.'
      : 'No readable inventory table found. Try a Sweet Home 3D file or a PDF with item names and dimensions.');
  }
  return entries;
}
