import { prepareInventory } from '../projectInventory';
import type { InventoryCategory, InventoryItem } from '../../types';

export type Field = 'itemNumber' | 'item' | 'width' | 'depth' | 'height' | 'wishlist'
  | 'originLocation' | 'destinationLocation' | 'comments' | 'category';

export interface InventoryImport {
  rows: InventoryItem[];
  warnings: string[];
}

const headings: Record<Field, string[]> = {
  itemNumber: ['#', 'no', 'number', 'item #', 'item no', 'item number', 'id', 'tag', 'label', 'ref'],
  item: ['item', 'item name', 'name', 'description', 'item description', 'piece', 'piece of furniture', 'furniture', 'furniture name'],
  width: ['w', 'width', 'width in', 'width inches'],
  depth: ['d', 'depth', 'depth in', 'depth inches'],
  height: ['h', 'height', 'height in', 'height inches'],
  wishlist: ['wishlist', 'wish list', 'wish', 'favorite', 'favourite', 'keep', '🖤', '♥', '❤', '♡'],
  originLocation: ['origination location', 'origination', 'origin location', 'origin', 'from', 'from room', 'current room', 'origin room', 'room', 'location'],
  destinationLocation: ['destination location', 'destination', 'to', 'to room', 'destination room', 'new room', 'move to'],
  comments: ['comments', 'comment', 'note', 'notes', 'remarks', 'special instructions'],
  category: ['section', 'category', 'type', 'inventory type', 'inventory section'],
};

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const key = (s: string) => normalize(s).replace(/[\s._:()"/\-\uFE0F]/g, '');
const columns = new Map(Object.entries(headings).flatMap(([field, names]) =>
  names.map(name => [key(name), field as Field] as const)));
export const columnFor = (text: string) => columns.get(key(text));

export function sectionFor(title: string): InventoryCategory | undefined {
  const name = normalize(title).replace(/\b(project|inventory|initial|final|sheet)\b/g, '').replace(/:|–|-/g, '').trim();
  if (/^furniture$/.test(name)) return 'furniture';
  if (/^(pictures?|artwork|art|paintings?|photos?)$/.test(name)) return 'pictures';
  if (/^(lamps?|lights?|lighting)$/.test(name)) return 'lamps';
  if (/^(rugs?|carpets?)$/.test(name)) return 'rugs';
}

export function readRow(cells: Partial<Record<Field, string>>, section?: InventoryCategory): InventoryItem | undefined {
  const item = cells.item?.trim();
  if (!item || /^(grand )?total(s)?\s*:?$/i.test(item)) return;
  return {
    id: 'fi-' + crypto.randomUUID(),
    category: sectionFor(cells.category ?? '') ?? section,
    itemNumber: cells.itemNumber?.trim(), item,
    width: cells.width?.trim() ?? '', depth: cells.depth?.trim() ?? '', height: cells.height?.trim() ?? '',
    wishlist: /^(yes|true|y|1|x|checked|on|keep|[✓✔☒☑♥❤🖤])$/iu.test(key(cells.wishlist ?? '')),
    originLocation: cells.originLocation?.trim() ?? '', destinationLocation: cells.destinationLocation?.trim() ?? '',
    comments: cells.comments?.trim() ?? '',
  };
}

/** Compare the visible values, ignoring internal IDs and floor plan metadata.
 * Consume matches one-to-one so a second identical chair can still be added. */
export function existingMatches(rows: InventoryItem[], existing: InventoryItem[]) {
  function signature(r: InventoryItem) {
    return JSON.stringify([r.category ?? 'furniture', r.wishlist,
      ...[r.item, r.width, r.depth, r.height, r.originLocation, r.destinationLocation, r.comments].map(normalize)]);
  }
  const pools = new Map<string, InventoryItem[]>();
  for (const row of prepareInventory(existing).numbered) {
    const k = signature(row);
    if (!pools.has(k)) pools.set(k, []);
    pools.get(k)!.push(row);
  }
  const matches = new Set<string>();
  // Match explicit labels before consuming unlabeled rows from a second sheet.
  for (const row of [...rows].sort((a, b) => Number(a.itemNumber == null) - Number(b.itemNumber == null))) {
    const pool = pools.get(signature(row));
    if (!pool?.length) continue;
    const pos = row.itemNumber == null ? 0 : pool.findIndex(r => r.itemNumber === row.itemNumber);
    if (pos < 0) continue;
    pool.splice(pos, 1);
    matches.add(row.id);
  }
  return matches;
}

/** Keep tape labels and explicit blank continuation lines. Generate numbers only
 * for formats without an item-number column, after all supplied labels. */
export function numberImportedRows(rows: InventoryItem[], existing: InventoryItem[]) {
  const { sheets } = prepareInventory([...existing, ...rows.filter(r => r.itemNumber != null)]);
  return rows.map(row => {
    const sheet = sheets.find(s => s.category === row.category) ?? sheets[0];
    return { ...row, category: sheet.category, itemNumber: row.itemNumber ?? String(sheet.nextNumber++) };
  });
}
