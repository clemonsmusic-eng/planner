import type { InventoryItem, InventoryVersion, Project, ProjectDocuments } from '../types';
import { normalizeDocuments } from './documents';

export const physicalId = (row: InventoryItem) => row.initialItemId || row.id;

/** A permanent numeric label independent of mutable tape labels, placement and
 * sequence. Use the original item's key when a Final row came from Initial.
 * The short code is a lookup key, never an authorization credential. */
export function inventoryNumber(projectId: string, row: InventoryItem) {
  const key = JSON.stringify([projectId, physicalId(row)]);
  let n = 14695981039346656037n;
  for (const byte of new TextEncoder().encode(key)) {
    n = BigInt.asUintN(64, (n ^ BigInt(byte)) * 1099511628211n);
  }
  return (n % 10000000000000000n).toString().padStart(16, '0').replace(/(....)(?=.)/g, '$1-');
}

export function inventoryUrl(base: string, code: string) {
  const url = new URL(base);
  url.search = '';
  url.hash = 'item=' + code;
  return url.href;
}

export interface TrackingMatch {
  project: Project;
  version: InventoryVersion;
  row: InventoryItem;
  excluded: boolean;
}

/** Labels always open the current Final record if there is one. Never silently
 * select the first of two ambiguous matches or revive a removed Final item. */
export function lookupLabel(projects: Project[], code: string): TrackingMatch | 'ambiguous' | undefined {
  const digits = code.replace(/[\s-]/g, '');
  if (!/^\d{16}$/.test(digits)) return;
  let match: TrackingMatch | undefined;
  for (const project of projects) {
    const docs = normalizeDocuments(project.documents);
    const matches = (row: InventoryItem) => inventoryNumber(project.id, row).replace(/-/g, '') === digits;
    const initial = docs.furniture.filter(matches);
    const final = (docs.finalInventory?.items ?? []).filter(matches);
    const removed = (docs.finalInventory?.removed ?? []).filter(matches);
    if (!initial.length && !final.length && !removed.length) continue;
    const row = final[0] ?? removed[0] ?? initial[0];
    if (match || initial.length > 1 || final.length + removed.length > 1 ||
        (initial.length && (final.length || removed.length) && row.initialItemId !== initial[0].id)) return 'ambiguous';
    match = { project, row, version: final.length || removed.length ? 'Final' : 'Initial', excluded: !!removed.length };
  }
  return match;
}

export type ItemUpdate = Pick<InventoryItem,'trackingStatus'|'trackedAt'|'disposition'>;

export function changeTracking(docs: ProjectDocuments, version: InventoryVersion, rowId: string, update: ItemUpdate) {
  const revise = (rows: InventoryItem[]) => rows.map(row => row.id === rowId ? { ...row, ...update } : row);
  if (version === 'Initial') return { ...docs, furniture: revise(docs.furniture) };
  if (!docs.finalInventory) return docs;
  return { ...docs, finalInventory: { ...docs.finalInventory, edited: true,
    items: revise(docs.finalInventory.items) } };
}

// Replacing an inventory may leave photos with no remaining item. Let the
// user relink those, while reserving photos belonging to restorable items.
export function unassignedPhotos(docs:ProjectDocuments) {
  const linked = new Set([
    ...docs.furniture, ...(docs.finalInventory?.items ?? []), ...(docs.finalInventory?.removed ?? []),
  ].map(physicalId));
  return (docs.photos.Inventory ?? []).filter(f => !f.inventoryItemId || !linked.has(f.inventoryItemId));
}

export type PrintKind = 'Packing' | 'Placement';

export function roomGroups(rows: InventoryItem[], kind: PrintKind) {
  const packing = kind === 'Packing';
  const map = new Map<string, { name: string; items: InventoryItem[] }>();
  for (const row of rows) {
    const room = (packing ? row.originLocation : row.destinationLocation)?.trim().replace(/\s+/g,' ');
    const key = room?.toLowerCase() || '';
    const group = map.get(key) ?? { name:room || 'Room not assigned', items:[] as InventoryItem[] };
    group.items.push(row);
    map.set(key,group);
  }
  return [...map.entries()].sort(([a],[b]) => Number(!a) - Number(!b) ||
    a.localeCompare(b,undefined,{numeric:true})).map(([,g]) => g);
}
