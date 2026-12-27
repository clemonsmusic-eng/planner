import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { BlobReader, ZipReader } from '@zip.js/zip.js/lib/zip-core-native.js';

const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/projectInventory';
    export * from './src/lib/inventoryExport';
    export * from './src/lib/documents';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const source = bundle.outputFiles[0].text + '\n//# sourceURL=inventory.mjs';
const { prepareInventory, moveInventoryItem, emptyInventoryItem, inventoryToPdf, inventoryToXlsx, normalizeDocuments } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const project = { inputs: { clientName: 'Example household' } };
const item = (id, fields = {}) => ({
  id, item: id, width: '', depth: '', height: '', wishlist: false,
  originLocation: '', destinationLocation: '', comments: '', ...fields,
});

test('legacy entries and other project documents survive opening the new inventory', () => {
  const docs = { furniture: [item('Chair'), item('Desk')], photos: { other: [{ id: 'photo' }] },
    floorPlans: [{ id: 'plan' }], supplyUsage: [{ id: 'boxes' }] };
  const copy = structuredClone(docs);
  const { sheets, numbered } = prepareInventory(normalizeDocuments(docs).furniture);
  assert.deepEqual(sheets.map(s => s.category), ['furniture', 'pictures', 'lamps', 'rugs']);
  assert.deepEqual(sheets.map(s => s.items.length), [2, 0, 0, 0]);
  assert.deepEqual(numbered.map(r => r.itemNumber), ['1', '2']);
  assert.deepEqual(normalizeDocuments(docs), copy);
  assert.deepEqual(normalizeDocuments(null).furniture, []);
  assert.equal(prepareInventory(numbered.slice(1)).sheets[0].items[0].itemNumber, '2');
});

test('numbering is per section and preserves labels, continuations and hidden rows', () => {
  const rows = [
    item('Seat'), item('Frame', { category: 'pictures' }), item('Extra', { itemNumber: 'A2' }),
    item('Part', { itemNumber: '' }), item('Photo', { category: 'pictures', wishlist: true }),
    item('Print', { category: 'pictures', itemNumber: '9' }),
  ];
  const { sheets } = prepareInventory(rows);
  assert.deepEqual(sheets[0].items.map(i => i.itemNumber), ['1', 'A2', '']);
  assert.deepEqual(sheets.map(s => s.nextNumber), [2, 10, 1, 1]);
  const filtered = prepareInventory(rows, true);
  assert.deepEqual(filtered.sheets[1].items.map(i => i.itemNumber), ['2']);
  const added = emptyInventoryItem(filtered.sheets[1], true);
  assert.equal(added.category, 'pictures');
  assert.equal(added.itemNumber, '10');
  assert.equal(added.wishlist, true);
  assert.equal(filtered.numbered.length, rows.length);
});

test('moving a row avoids duplicate numeric labels and preserves its details', () => {
  const rows = [item('Light', { depth: 'R', wishlist: true }), item('Fixture', { category: 'lamps' }),
    item('Spare', { itemNumber: 'Z4' })];
  const moved = moveInventoryItem(rows, 'Light', 'lamps');
  assert.equal(moved.length, rows.length);
  assert.deepEqual(moved.at(-1), { ...rows[0], category: 'lamps', itemNumber: '2' });
  assert.equal(moveInventoryItem(moved, 'Spare', 'lamps').at(-1).itemNumber, 'Z4');
  assert.equal(rows[0].category, undefined);
});

test('printable form starts each section on a fresh page and keeps long comments', async () => {
  const { sheets } = prepareInventory([]);
  const blank = await inventoryToPdf(project, sheets, false).blob.text();
  assert.match(blank, /\/Type \/Pages \/Count 4 /);
  for (const heading of ['Project Inventory', 'Furniture', 'Pictures', 'Lamps', 'Rugs']) {
    assert.ok(blank.includes('(' + heading + ') Tj'));
  }
  assert.ok(sheets.every(s => s.items.length === 0));
  const notes = item('Sketch', { category: 'pictures', wishlist: true, comments: 'Long note '.repeat(500) + 'EndOfNote' });
  const pictures = prepareInventory([notes], true).sheets[1];
  const pdf = await inventoryToPdf(project, [pictures], true).blob.text();
  assert.ok(pdf.match(/\(Pictures\) Tj/g).length >= 2);
  assert.ok(pdf.includes('EndOfNote'));
  assert.ok(!pdf.includes('(Furniture) Tj'));
});

test('Excel includes four worksheets, numbers, round measurements, check marks and escaped comments', async () => {
  const rows = [item('Shade', { category: 'lamps', width: '12.5', depth: 'R', itemNumber: 'B1',
    comments: 'Glass & metal <care>', wishlist: true })];
  const { blob } = inventoryToXlsx(project, prepareInventory(rows).sheets, false);
  const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false, checkCrc32: true });
  try {
    const files = await reader.getEntries();
    const read = async name => new TextDecoder().decode(await files.find(f => f.filename === name).arrayBuffer());
    const names = [...(await read('xl/workbook.xml')).matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(names, ['Furniture', 'Pictures', 'Lamps', 'Rugs']);
    const sheet = await read('xl/worksheets/sheet3.xml');
    assert.ok(sheet.includes('topLeftCell="A2"'));
    assert.ok(sheet.includes('>B1</t>'));
    assert.ok(sheet.includes('<v>12.5</v>'));
    assert.ok(sheet.includes('>R</t>'));
    assert.ok(sheet.includes('>Yes</t>'));
    assert.ok(sheet.includes('Glass &amp; metal &lt;care&gt;'));
    assert.ok(!(await read('xl/worksheets/sheet1.xml')).includes('Shade'));
  } finally {
    await reader.close();
  }
});
