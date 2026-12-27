import { read, utils, type CellObject, type WorkSheet } from 'xlsx';
import { columnFor, readRow, sectionFor, type Field, type InventoryImport } from './rows';

// Iterate stored cells only. Empty, formatted columns can extend a worksheet's
// declared range all the way to the last column of Excel.
function lines(sheet: WorkSheet) {
  const rows = new Map<number, Map<number, string>>();
  for (const address of Object.keys(sheet)) {
    if (!/^[A-Z]+[0-9]+$/.test(address)) continue;
    const cell = sheet[address] as CellObject;
    if (cell.t === 'e' || cell.v == null) continue;
    const text = String(cell.w ?? cell.v).trim();
    if (!text) continue;
    const { r, c } = utils.decode_cell(address);
    if (!rows.has(r)) rows.set(r, new Map());
    rows.get(r)!.set(c, text);
  }
  return [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row);
}

export function readExcelInventory(bytes: Uint8Array): InventoryImport {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b) && !(bytes[0] === 0xd0 && bytes[1] === 0xcf)) {
    throw new Error('This file isn’t a readable Excel workbook. Save it as .xlsx and try again.');
  }
  const workbook = read(bytes, { type: 'array', cellFormula: false, cellHTML: false, bookVBA: false });
  const result: InventoryImport = { rows: [], warnings: [] };
  workbook.SheetNames.forEach((name, i) => {
    if (workbook.Workbook?.Sheets?.[i]?.Hidden) return;
    const sheet = workbook.Sheets[name];
    if (!sheet) return;
    let section = sectionFor(name);
    let header = new Map<Field, number>();
    for (const row of lines(sheet)) {
      const found = new Map<Field, number>();
      for (const [col, text] of row) {
        const field = columnFor(text);
        if (field && !found.has(field)) found.set(field, col);
      }
      const first = row.values().next().value ?? '';
      const singleHeading = !header.size && row.size === 1 && !sectionFor(first);
      if (found.has('item') && (found.size > 1 || singleHeading)) {
        header = found;
        continue;
      }
      if (row.size === 1 && sectionFor(first) && (!header.size || !row.has(header.get('item')!))) {
        section = sectionFor(first);
        continue;
      }
      if (!header.size) continue;
      const cells: Partial<Record<Field, string>> = {};
      for (const [field, col] of header) cells[field] = row.get(col) ?? '';
      const item = readRow(cells, section);
      if (item) result.rows.push(item);
    }
    if (!header.size) result.warnings.push('Skipped “' + name + '” because it has no Item or Name column.');
  });
  if (!result.rows.length) throw new Error('No inventory rows found. Include an Item or Name column with an item on each filled row.');
  return result;
}
