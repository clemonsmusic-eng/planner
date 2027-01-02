import type { ProjectFile } from '../types';
import { isNativePlan, type PlanEntry } from './finalInventory';
import { readPlan } from './sweetHome/archive';
import { floorFurniture, type Plan } from './sweetHome/plan';
import { inches } from './sweetHome/geometry';
import { readPdfInventory } from './pdfInventory';

import { roomInspector } from './sweetHome/placement';

const dimension = (cm: number) => cm > 0 ? inches(cm).replace('″', '') : '';

export function planEntries(plan: Plan): PlanEntry[] {
  return plan.floors.flatMap(floor => {
    const inspect = roomInspector(floor);
    return floorFurniture(floor).map(piece => {
      const placement = inspect(piece);
      return {
        key: piece.sourceId, item: piece.name, light: piece.light,
        width: dimension(piece.width), depth: dimension(piece.depth), height: dimension(piece.height),
        placement,
        destination: placement.room && placement.room !== 'Unnamed room' ? placement.room : plan.floors.length > 1 ? floor.name : '',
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
