import type { FinalInventory, InventoryCategory, InventoryItem, ProjectDocuments, ProjectFile } from '../types';
import { prepareInventory } from './projectInventory';

export const isNativePlan = (file: ProjectFile) => /\.sh3[dx]$/i.test(file.name);
export const isInventoryPlan = (file: ProjectFile) => isNativePlan(file) || /\.pdf$/i.test(file.name) || file.type === 'application/pdf';

export interface PlanEntry {
  key?: string;
  item: string;
  width: string;
  depth: string;
  height: string;
  destination?: string;
  light?: boolean;
  /** Transient inspection data. Never persist room geometry on inventory items. */
  placement?: {
    status: 'inside' | 'outside' | 'crosses' | 'unknown';
    room?: string;
    width?: string;
    depth?: string;
  };
}

export function categoryFor(piece: PlanEntry): InventoryCategory {
  if (piece.light || /\b(lamps?|lights?|chandelier|sconce|l\d+)\b/i.test(piece.item)) return 'lamps';
  if (/\b(rugs?|carpets?|r\d+)\b/i.test(piece.item)) return 'rugs';
  if (/\b(pictures?|paintings?|print|artwork|wall art|photos?|p\d+)\b/i.test(piece.item)) return 'pictures';
  return 'furniture';
}

export function copyInitial(rows: InventoryItem[]): FinalInventory {
  return { items: prepareInventory(rows).numbered.map(r => ({ ...r, id: 'final-' + r.id, initialItemId: r.id })) };
}

export function removeFinalRows(final: FinalInventory, ids: Set<string>): FinalInventory {
  return {
    ...final,
    items: final.items.filter(row => !ids.has(row.id)),
    removed: [...(final.removed ?? []), ...final.items.filter(row => ids.has(row.id))],
  };
}

export function restoreFinalRows(final: FinalInventory, ids: Set<string>): FinalInventory {
  const removed = final.removed ?? [];
  const items = [...final.items];
  const labels = prepareInventory(items).sheets.map(s => ({
    category: s.category, next: s.nextNumber, used: new Set(s.items.map(row => row.itemNumber)),
  }));
  for (const row of removed) {
    if (!ids.has(row.id)) continue;
    const sheet = labels.find(s => s.category === row.category) ?? labels[0];
    let label = row.itemNumber ?? '';
    while (label && sheet.used.has(label)) label = String(sheet.next++);
    sheet.used.add(label);
    items.push({ ...row, itemNumber: label });
  }
  items.sort((a, b) => (a.planOrder ?? Number.MAX_SAFE_INTEGER) - (b.planOrder ?? Number.MAX_SAFE_INTEGER));
  return { ...final, items, removed: removed.filter(row => !ids.has(row.id)) };
}

const normalized = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

export function keyedPieces(pieces: PlanEntry[]) {
  const occurrences = new Map<string, number>();
  return pieces.map(piece => {
    const base = piece.key ? 'id:' + piece.key : 'name:' + normalized(piece.item);
    const count = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, count);
    return { piece, planKey: JSON.stringify([base, count]) };
  });
}

/** Match repeated names one-to-one. Stable Sweet Home IDs take precedence. */
function byName(rows: InventoryItem[]) {
  const index = new Map<string, InventoryItem[]>();
  for (const row of rows) {
    const name = normalized(row.item);
    if (!index.has(name)) index.set(name, []);
    index.get(name)!.push(row);
  }
  return index;
}

/**
 * The plan controls membership and measurements, including duplicate chairs.
 * A matching inventory row contributes its tape label and human-entered notes.
 * Rebuilding from the source never appends another copy of its pieces.
 */
export function mirrorPlan(docs: ProjectDocuments, file: ProjectFile, pieces: PlanEntry[]): FinalInventory {
  const old = docs.finalInventory;
  const removed = new Set(old?.removed?.map(row => row.id));
  const previous = [...(old?.items ?? []), ...(old?.removed ?? [])];
  const byKey = new Map(previous.filter(r => r.planKey).map(r => [r.planKey, r]));
  const entries = keyedPieces(pieces).map(({ piece, planKey }) => ({ piece, planKey, match: byKey.get(planKey) }));
  // A newly added chair must never steal a later chair's ID or exclusion.
  const reserved = new Set(previous.map(row => row.initialItemId));
  const existingIds = new Set(previous.map(row => row.id));
  const manual = byName(previous.filter(row => !row.planKey));
  const initial = byName(prepareInventory(docs.furniture).numbered.filter(row => !reserved.has(row.id)));
  const matched = entries.map(({ piece, planKey, match }, planOrder) => {
    const name = normalized(piece.item);
    const plainName = name.replace(/^#?\d+[.\s):–-]+/, '');
    const prior = match ?? manual.get(name)?.shift() ?? manual.get(plainName)?.shift();
    const original = prior ? undefined : initial.get(name)?.shift() ?? initial.get(plainName)?.shift();
    const row = prior ?? original;
    const id = 'plan-' + file.id + '-' + planOrder;
    return {
      // Carry the human-entered tracking data with the same physical item.
      ...row,
      id: prior?.id ?? (existingIds.has(id) ? 'plan-' + crypto.randomUUID() : id),
      planKey, planOrder,
      initialItemId: prior?.initialItemId ?? original?.id,
      category: row?.category ?? categoryFor(piece),
      itemNumber: row?.itemNumber,
      item: piece.item, width: piece.width, depth: piece.depth, height: piece.height,
      destinationLocation: piece.destination || row?.destinationLocation || '',
      originLocation: row?.originLocation ?? '',
      comments: row?.comments ?? '',
      wishlist: row?.wishlist ?? false,
    };
  });
  const next = new Map<InventoryCategory, number>();
  for (const { category, itemNumber } of matched) {
    if (itemNumber && /^\d+$/.test(itemNumber) && Number.isSafeInteger(+itemNumber)) {
      next.set(category, Math.max(next.get(category) ?? 1, +itemNumber + 1));
    }
  }
  const result: FinalInventory = { source: { id: file.id, name: file.name }, items: [], removed: [] };
  for (const row of matched) {
    if (row.itemNumber == null) {
      const number = next.get(row.category) ?? 1;
      row.itemNumber = String(number);
      next.set(row.category, number + 1);
    }
    if (removed.has(row.id)) result.removed!.push(row);
    else result.items.push(row);
  }
  return result;
}
