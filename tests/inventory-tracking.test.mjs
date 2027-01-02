import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: [
      'inventoryTracking','inventoryPrint','documents','finalInventory','projectInventory',
    ].map(name => "export * from './src/lib/" + name + "';").join('\n'),
    resolveDir:process.cwd(),
  },
  bundle:true, platform:'node', format:'esm', write:false,
});
const source = outputFiles[0].text + '\n//# sourceURL=inventory-tracking.mjs';
const { inventoryNumber, inventoryUrl, physicalId, lookupLabel, changeTracking, unassignedPhotos, allFileIds, normalizeDocuments,
  copyInitial, mirrorPlan, removeFinalRows, restoreFinalRows, roomGroups, roomPdf, labelsPdf, moveInventoryItem } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const chair = { id:'row-1', itemNumber:'B', item:'Chair', width:'21', depth:'29', height:'30',
  originLocation:'Den', destinationLocation:'Lounge', comments:'Fragile', disposition:'Moving' };
const copy = { ...chair, id:'row-2' };
const project = { id:'p-example', inputs:{ clientName:'Sample family' } };
const code = inventoryNumber(project.id,chair);
const lookup = documents => lookupLabel([{...project,documents}],code);

test('codes are independent of editable labels and survive moving sections and copying to Final', () => {
  assert.match(code,/^\d{4}(-\d{4}){3}$/);
  assert.notEqual(code, inventoryNumber(project.id,copy));
  assert.notEqual(code, inventoryNumber('p-other',chair));
  const [moved] = moveInventoryItem([chair],chair.id,'lamps');
  const row = copyInitial([{...moved,item:'Lamp',itemNumber:'5'}]).items[0];
  assert.equal(code,inventoryNumber(project.id,row));
  assert.equal(physicalId(row),physicalId(chair));
  assert.equal(inventoryUrl('https://example.org/planner/?client=secret#anything',code),
    'https://example.org/planner/#item=' + code);
});

test('scanning prefers Final, including removals, and blocks ambiguous or unknown items', () => {
  const docs = normalizeDocuments({ furniture:[chair,copy] });
  assert.equal(lookup(docs).version,'Initial');
  const final = copyInitial(docs.furniture);
  const id = final.items[0].id;
  assert.equal(lookup({...docs, finalInventory:final}).row.id,id);
  const removed = removeFinalRows(final,new Set([id]));
  assert.equal(lookup({...docs, finalInventory:removed}).excluded,true);
  assert.equal(lookup({...docs, finalInventory:restoreFinalRows(removed,new Set([id]))}).excluded,false);
  assert.equal(lookup({ furniture:[chair,chair] }),'ambiguous');
  assert.equal(lookup({ furniture:[copy] }),undefined);
});

test('tracking edits preserve existing documents, references and Initial data during a floor-plan refresh', () => {
  const photos = { Inventory:[{ id:'photo', inventoryItemId:chair.id }] };
  const docs = normalizeDocuments({ furniture:[chair], photos, finalInventory:copyInitial([chair]),
    roomDimensions:[{name:'Lounge',width:'150',depth:'240'}] });
  const update = { disposition:'Family pickup', trackingStatus:'Released', trackedAt:'2026-12-31T09:00:00Z' };
  const changed = changeTracking(docs,'Final',docs.finalInventory.items[0].id,update);
  assert.equal(changed.furniture[0].disposition,'Moving');
  assert.equal(changed.finalInventory.edited,true);
  const file = { id:'drawing', name:'floor.sh3d' };
  const [mapped] = mirrorPlan(changed,file,[{item:'Chair',key:'id'}]).items;
  assert.equal(mapped.trackingStatus,'Released');
  assert.equal(mapped.disposition,'Family pickup');
  assert.equal(mapped.trackedAt,update.trackedAt);
  assert.equal(inventoryNumber(project.id,mapped),code);
  assert.equal(physicalId(mapped),photos.Inventory[0].inventoryItemId);
  assert.deepEqual(allFileIds(changed),['photo']);
  assert.deepEqual(normalizeDocuments(JSON.parse(JSON.stringify(changed))),changed);
});

test('unassigned photos can be reused after replacing inventory, preserving excluded and active links', () => {
  const photos = { Inventory:[{id:'loose'},{id:'old',inventoryItemId:'discarded'},
    {id:'attached',inventoryItemId:chair.id},{id:'excluded',inventoryItemId:copy.id}] };
  const finalInventory = removeFinalRows(copyInitial([copy]),new Set(['final-' + copy.id]));
  const docs = normalizeDocuments({ furniture:[chair], photos, finalInventory });
  assert.deepEqual(unassignedPhotos(docs).map(f => f.id),['loose','old']);
});

test('room sheets group by origin or destination across sections, preserving blank rooms', async () => {
  const rows = [chair,{...copy,originLocation:' den ',destinationLocation:'Office'},
    {...chair, id:'art', category:'pictures',originLocation:'',destinationLocation:'Lounge'}];
  const packing = roomGroups(rows,'Packing');
  assert.deepEqual(packing.map(g => [g.name,g.items.length]),[['Den',2],['Room not assigned',1]]);
  assert.deepEqual(roomGroups(rows,'Placement').map(g => [g.name,g.items.length]),[['Lounge',2],['Office',1]]);
  for (const kind of ['Packing','Placement']) {
    const pdf = await roomPdf(project,rows,'Final',kind).text();
    assert.match(pdf,/^%PDF/);
    assert.match(pdf,/\/Count 2\b/);
    assert.ok(pdf.includes(kind + ' sheet'));
    assert.ok(pdf.includes(code));
    assert.match(pdf,/Fragile/);
  }
});

test('QR labels are printable locally in sets of ten and reject duplicate IDs', async () => {
  const base = 'https://example.org/planner/';
  const rows = Array.from({length:11},(_,i)=>({...chair,id:'row-'+(i+1)}));
  const pdf = await labelsPdf(project,rows,base).text();
  assert.match(pdf,/^%PDF/);
  assert.match(pdf,/\/Count 2\b/);
  assert.ok(pdf.includes(code));
  assert.ok(!pdf.includes(project.inputs.clientName));
  assert.equal(pdf.match(/SMOOTH TRANSITIONS/g).length,11);
  assert.throws(() => labelsPdf(project,[chair,chair],base),/Repeated item IDs/);
});
