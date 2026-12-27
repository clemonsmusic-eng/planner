import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import * as pdf from 'pdfjs-dist/legacy/build/pdf.mjs';
import { utils, write } from 'xlsx';

const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/inventoryImport/rows';
    export * from './src/lib/inventoryImport/excel';
    export * from './src/lib/inventoryImport/pdf';
    export * from './src/lib/projectInventory';
    export * from './src/lib/inventoryExport';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'browser', write: false, external: ['pdfjs-dist', 'pdfjs-dist/*'],
});
const code = bundle.outputFiles[0].text + '\n//# sourceURL=inventory-import.mjs';
const { readExcelInventory, readInventoryPdf, readRow, existingMatches, numberImportedRows,
  prepareInventory, inventoryToPdf, inventoryToXlsx } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

const project = { inputs: { clientName: 'Example' } };
const workbook = (sheets, bookType = 'xlsx') => {
  const book = utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) utils.book_append_sheet(book, utils.aoa_to_sheet(rows), name);
  return new Uint8Array(write(book, { type: 'array', bookType }));
};
const noId = ({ id, ...data }) => data;
const readPdf = blob => readInventoryPdf(blob, pdf);

for (const format of ['xls', 'xlsx']) {
  test(format + ' supports multiple sheets, reordered headings, wishlist cells and blank form rows', () => {
    const { rows, warnings } = readExcelInventory(workbook({
      Cover: [['Do not import this page']],
      Furniture: [['Inventory'], ['ID', 'Depth', 'Description', 'From', 'To', 'Wish list', 'W', 'Notes'],
        ['A4', 'R', 'Table', 'Office', 'Study', true, 23.5, 'Fragile'], ['', '', 'Leaf'], ['5']],
      'Lamp Inventory': [['No.', 'Name', 'Wishlist'], [1, 'Reading lamp', false]],
      Mixed: [['Item name', 'Section', 'Comments'], ['Runner', 'Rugs', 'Roll'], ['Sketch', 'Picture', 'Box']],
    }, format));
    assert.equal(warnings.length, 1);
    assert.equal(rows.length, 5);
    assert.equal(new Set(rows.map(r => r.id)).size, 5);
    assert.deepEqual(rows.map(r => r.category), ['furniture','furniture','lamps','rugs','pictures']);
    assert.deepEqual(noId(rows[0]), { itemNumber: 'A4', category: 'furniture', item: 'Table',
      width: '23.5', depth: 'R', height: '', originLocation: 'Office', destinationLocation: 'Study',
      wishlist: true, comments: 'Fragile' });
    assert.equal(rows[1].itemNumber, '');
    assert.equal(rows[2].wishlist, false);
    assert.equal(rows[3].itemNumber, undefined);
  });
}

test('duplicates consume one existing match per occurrence and compare all visible fields', () => {
  const first = readRow({ item: 'Chair', itemNumber: '1' }, 'furniture');
  const chair = () => readRow({ item: 'chair' }, 'furniture');
  const incoming = [chair(), chair(), { ...chair(), comments: 'Keep' }, { ...chair(), itemNumber: '3' }];
  const matches = existingMatches(incoming, [first]);
  assert.deepEqual([...matches], [incoming[0].id]);
  assert.equal(existingMatches([incoming[2], incoming[3]], [first]).size, 0);
  const add = numberImportedRows(incoming.filter(r => !matches.has(r.id)), [first]);
  assert.deepEqual(add.map(r => r.itemNumber), ['4', '5', '3']);
  assert.equal(first.itemNumber, '1');
});

test('unnumbered Excel lists leave the destination section open for review', () => {
  const { rows } = readExcelInventory(workbook({ Sheet1: [['Item'], ['Wool runner'], ['Hall rug']] }));
  assert.equal(rows[0].category, undefined);
  const assigned = rows.map(r => ({ ...r, category: 'rugs' }));
  assert.deepEqual(numberImportedRows(assigned, []).map(r => r.itemNumber), ['1','2']);
});

const items = [
  readRow({ itemNumber: 'B1', item: 'Coffee table', width: '20.5', depth: 'R', height: '18',
    originLocation: 'Guest bedroom', destinationLocation: 'Living room', comments: 'Wrap the top separately and store the legs together in one box.' }, 'furniture'),
  readRow({ itemNumber: '', item: 'Extension' }, 'furniture'),
  readRow({ itemNumber: '2', item: 'Wall print', wishlist: 'Yes', destinationLocation: 'Gallery' }, 'pictures'),
  readRow({ itemNumber: '1', item: 'Task lamp', comments: 'Carry carefully' }, 'lamps'),
  readRow({ itemNumber: '1', item: 'Runner', wishlist: 'x', width: '35' }, 'rugs'),
];
const sheets = prepareInventory(items).sheets;
test('the planner Excel export reads back all four sections without duplicating rows', async () => {
  const { blob } = inventoryToXlsx(project, sheets, false, 'Initial');
  const result = readExcelInventory(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(result.rows.map(noId), items.map(noId));
  assert.equal(existingMatches(result.rows, items).size, items.length);
});
test('the printed form preserves checked boxes, wrapped notes and blank labels, skipping empty lines', async () => {
  const result = await readPdf(inventoryToPdf(project, sheets, false, 'Initial').blob);
  assert.deepEqual(result.rows.map(noId), items.map(noId));
  assert.equal(existingMatches(result.rows, items).size, items.length);
});
test('invalid, blank and unrelated sources cannot replace a saved inventory', async () => {
  assert.throws(() => readExcelInventory(new Uint8Array([1, 2, 3])), /workbook/);
  assert.throws(() => readExcelInventory(workbook({ Notes: [['Budget','Cost'],['Packing',50]] })), /No inventory/);
  await assert.rejects(readPdf(inventoryToPdf(project, prepareInventory([]).sheets, false, 'Initial').blob), /No readable inventory/);
});
