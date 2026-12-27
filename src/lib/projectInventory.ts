import { INVENTORY_CATEGORIES, type InventoryCategory, type InventoryItem } from '../types';

export const categoryNames: Record<InventoryCategory, string> = {
  furniture: 'Furniture', pictures: 'Pictures', lamps: 'Lamps', rugs: 'Rugs',
};

export interface InventorySheet {
  category: InventoryCategory;
  items: (InventoryItem & { itemNumber: string })[];
  nextNumber: number;
}

/** Number legacy rows before filtering. Keep the original order for saving edits. */
export function prepareInventory(rows: InventoryItem[], wishlistOnly = false) {
  const sheets: InventorySheet[] = INVENTORY_CATEGORIES.map(category => ({ category, items: [], nextNumber: 1 }));
  const numbered = rows.map(row => {
    const sheet = sheets.find(s => s.category === row.category) ?? sheets[0];
    const itemNumber = row.itemNumber ?? String(sheet.nextNumber);
    // Custom tape labels and blank continuation lines don't consume a number.
    const n = Number(itemNumber);
    if (/^\d+$/.test(itemNumber) && Number.isSafeInteger(n)) sheet.nextNumber = Math.max(sheet.nextNumber, n + 1);
    const item = { ...row, itemNumber, category: sheet.category };
    if (!wishlistOnly || item.wishlist) sheet.items.push(item);
    return item;
  });
  return { sheets, numbered };
}

export function moveInventoryItem(rows: InventoryItem[], id: string, category: InventoryCategory) {
  const { sheets, numbered } = prepareInventory(rows);
  const row = numbered.find(r => r.id === id);
  if (!row || row.category === category) return rows;
  const target = sheets.find(s => s.category === category)!;
  // Resolve numeric collisions even when the other item is hidden by the wishlist filter.
  const label = row.itemNumber;
  const taken = /^\d+$/.test(label) && target.items.some(i => i.itemNumber === label);
  const moved = { ...row, category, itemNumber: taken ? String(target.nextNumber) : label };
  return [...numbered.filter(r => r.id !== id), moved];
}

export function emptyInventoryItem(sheet: InventorySheet, wishlist: boolean): InventoryItem {
  return {
    id: 'fi-' + crypto.randomUUID(),
    category: sheet.category,
    itemNumber: String(sheet.nextNumber),
    item: '', width: '', depth: '', height: '',
    wishlist, originLocation: '', destinationLocation: '', comments: '',
  };
}
