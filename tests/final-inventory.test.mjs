import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import { build } from 'esbuild';

globalThis.DOMParser = DOMParser;
const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/documents';
    export * from './src/lib/finalInventory';
    export * from './src/lib/projectInventory';
    export * from './src/lib/inventoryExport';
    export * from './src/lib/readPlanInventory';
    export * from './src/lib/pdfInventory';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'node', write: false, external: ['pdfjs-dist', 'pdfjs-dist/*'],
});
const source = bundle.outputFiles[0].text + '\n//# sourceURL=final-inventory.mjs';
const {
  mirrorPlan, copyInitial, normalizeDocuments, removeFinalRows, restoreFinalRows,
  readPlanInventory, pdfTableEntries, prepareInventory, inventoryToPdf, inventoryToXlsx,
} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const file = { name: 'Drawing.sh3x', id: 'file-1' };
const piece = (item, key) => ({ item, key, width: '21', depth: '24', height: '33' });
const chair = {
  id: 'a', item: 'Chair', itemNumber: 'B4', comments: 'Wrap separately', wishlist: true,
  width: '15', depth: 'R', height: '', originLocation: 'Den', destinationLocation: '',
};
const docs = () => normalizeDocuments({ furniture: [{ ...chair }], floorPlans: [file] });

test('legacy entries stay in Initial, edits to Final are independent and an empty Final stays empty', () => {
  const d = docs();
  assert.equal(d.finalInventory, undefined);
  const final = copyInitial(d.furniture);
  final.items[0].item = 'Edited';
  assert.equal(d.furniture[0].item, 'Chair');
  assert.notEqual(final.items[0].id, chair.id);
  const empty = removeFinalRows(final, new Set([final.items[0].id]));
  const saved = normalizeDocuments(JSON.parse(JSON.stringify({ ...d, finalInventory: empty })));
  assert.deepEqual(saved.finalInventory.items, []);
  assert.equal(saved.finalInventory.removed.length, 1);
  saved.furniture.length = 0;
  const restored = restoreFinalRows(saved.finalInventory, new Set([final.items[0].id]));
  assert.equal(restored.items[0].item, 'Edited');
  assert.equal(restored.removed.length, 0);
  assert.equal(saved.furniture.length, 0);
  assert.deepEqual(saved.floorPlans, [file]);
});

for (const ext of ['sh3d', 'sh3x']) {
  test('Final uses all floors, room names and preview measurements from .' + ext + ', excluding off-plan items', async () => {
    const bytes = await readFile(new URL('fixtures/two-floors.' + ext, import.meta.url));
    const plan = { id: 'file', name: 'Model.' + ext.toUpperCase() };
    const entries = await readPlanInventory(plan, new Blob([bytes]));
    const d = docs();
    d.furniture.push({ ...chair, id: 'b', item: 'Piano' });
    const final = mirrorPlan(d, plan, entries);
    assert.deepEqual(final.items.map(r => r.item), ['Sofa', 'Chair', 'Table', 'Desk']);
    assert.deepEqual(final.items.map(r => r.destinationLocation), ['Living room', 'Living room', 'Kitchen', 'Study']);
    assert.deepEqual(['width', 'depth', 'height'].map(key => final.items[0][key]), ['85', '37', '31.1']);
    const match = final.items[1];
    assert.equal(match.width, '23.6');
    for (const field of ['comments','wishlist','originLocation','itemNumber']) assert.equal(match[field], chair[field]);
    assert.deepEqual(d.furniture[0], chair);
    assert.deepEqual(final.source, plan);
  });
}

test('hidden objects and openings are omitted, groups are flattened, all four categories are supported', async () => {
  const xml = '<home><doorOrWindow name="Door"/><pieceOfFurniture visible="false" name="Hidden"/>' +
    '<furnitureGroup><pieceOfFurniture name="Seat"/><pieceOfFurniture name="Landscape painting"/>' +
    '<light name="Pendant"/><pieceOfFurniture name="Rug"/></furnitureGroup></home>';
  const entries = await readPlanInventory(file, new Blob([xml]));
  const final = mirrorPlan(docs(), file, entries);
  assert.deepEqual(final.items.map(r => r.category), ['furniture','pictures','lamps','rugs']);
  assert.deepEqual(final.items.map(r => r.itemNumber), ['1','1','1','1']);
  assert.equal(final.items[2].width, '');
});

test('re-sync follows piece IDs through reorder, addition, rename and deletion without resurrecting removed rows', () => {
  const d = docs();
  const first = mirrorPlan(d, file, [piece('Chair', 'a'), piece('Chair', 'b'), piece('Desk', 'c')]);
  const [a,b] = first.items;
  assert.equal(a.comments, chair.comments);
  assert.equal(b.comments, '');
  d.finalInventory = removeFinalRows(first, new Set([b.id]));
  const revision = [piece('Chair', 'new'), piece('Chair', 'b'), { ...piece('Armchair', 'a'), width: '29' }];
  const next = mirrorPlan(d, { ...file, id: 'revision' }, revision);
  assert.deepEqual(next.items.map(r => r.item), ['Chair','Armchair']);
  assert.equal(next.removed[0].id, b.id);
  assert.equal(next.items[1].id, a.id);
  assert.equal(next.items[1].width, '29');
  assert.equal(next.items[1].comments, chair.comments);
  assert.equal(next.items[0].comments, '');
  const again = mirrorPlan({ ...d, finalInventory: next }, next.source, revision);
  assert.deepEqual(again, next);
  const all = restoreFinalRows(again, new Set([b.id]));
  assert.equal(new Set(all.items.map(r => r.id)).size, 3);
  assert.deepEqual(all.items.map(r => r.planOrder), [0, 1, 2]);
  assert.equal(all.removed.length, 0);
});

test('repeated names without IDs remain distinct when syncing a legacy plan again', () => {
  const plan = [piece('Chair'), piece('Chair'), piece('Chair')];
  const d = docs();
  const first = mirrorPlan(d, file, plan);
  d.finalInventory = removeFinalRows(first, new Set(first.items.slice(1).map(r => r.id)));
  assert.deepEqual(mirrorPlan(d, file, plan), d.finalInventory);
});

test('a failed or empty plan cannot clear an existing inventory', async () => {
  await assert.rejects(readPlanInventory(file, new Blob(['<home><doorOrWindow/></home>'])), /no visible furniture/);
  await assert.rejects(readPlanInventory(file, new Blob(['<not-a-plan/>'])));
});

test('PDF tables require recognizable headers and numeric measurements', () => {
  const line = (y, values) => values.map((text, i) => ({ text, y, x: [50, 190, 250, 310][i], width: 30 }));
  const drawing = line(300, ['Dining room', '12', '34']);
  assert.deepEqual(pdfTableEntries(drawing), []);
  const parsed = pdfTableEntries([...drawing, ...line(200, ['Name','Width','Depth','Height']),
    ...line(180, ['Night stand','18','22.5','24']), ...line(160, ['Page footer','of','two'])]);
  assert.deepEqual(parsed, [{ item: 'Night stand', width: '18', depth: '22.5', height: '24' }]);
});

test('exports identify the selected version and Final prints no extra numbered blanks', async () => {
  const project = { inputs: { clientName: 'Sample' } };
  const sheets = [prepareInventory([chair]).sheets[0]];
  const initial = inventoryToPdf(project, sheets, false, 'Initial');
  const final = inventoryToPdf(project, sheets, false, 'Final');
  assert.match(initial.filename, /Initial/);
  assert.match(final.filename, /Final/);
  assert.match(await initial.blob.text(), /\(43\) Tj/);
  assert.doesNotMatch(await final.blob.text(), /\(43\) Tj/);
  assert.match(await final.blob.text(), /Project Inventory - Final/);
  assert.match(inventoryToXlsx(project, sheets, false, 'Final').filename, /Final/);
});
