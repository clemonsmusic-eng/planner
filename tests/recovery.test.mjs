import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
const bundle = await build({
  entryPoints: ['src/lib/recovery.ts'], bundle: true, format: 'esm', write: false,
});
const { previewLines, changedFields, restoreBlock, deviceLabel, deviceError } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const state = { phase: 'idle', pending: 0, conflicts: [], filesWaiting: 0 };
test('restore requires clean sync, no drafts and no unresolved local changes', () => {
  assert.equal(restoreBlock(state, false, false, 0), '');
  for (const changes of [{phase:'conflict'}, {phase:'syncing'}, {phase:'unlinked'}, {phase:'off'}, {phase:'error'},
    {pending:1}, {conflicts:[{}]}, {filesWaiting:1}, {teamError:'error'}]) {
    assert.ok(restoreBlock({...state,...changes}, false, false, 0));
  }
  assert.ok(restoreBlock(state,true,false,0));
  assert.ok(restoreBlock(state,false,true,0));
  assert.ok(restoreBlock(state,false,false,1));
});

test('preview shows only the selected scope, separating linked inventory photos and other files', () => {
  const live = {inputs:{clientName:'Example'},documents:{furniture:[],photos:{Inventory:[{id:'other'}]}}};
  const saved = {inputs:{clientName:'Example',shiftNotes:['note']},
    documents:{furniture:[],floorPlans:[{}],photos:{Inventory:[{id:'item', inventoryItemId:'a'}]}}};
  assert.deepEqual(changedFields(live,saved,'inventory'), ['Item Photos']);
  assert.deepEqual(changedFields(live,saved,'schedule'), ['Shift Notes']);
  assert.deepEqual(changedFields(live,saved,'project').sort(), ['Documents','Shift Notes']);
  assert.deepEqual(previewLines(null,'team'), ['Deleted']);
  assert.deepEqual(previewLines({documents:{furniture:[{id:'a'}]}},'inventory'), ['1 initial item','Final inventory unstarted']);
  assert.deepEqual(previewLines({schedule:{days:[{date:'2027-01-03',entries:[{}]}]}},'schedule'), ['1 shift over 1 day','2027-01-03']);
  assert.deepEqual(changedFields({name:'Sam',profile_id:'a'},{name:'Pat',profile_id:'b'},'team'),['Name']);
  assert.deepEqual(previewLines(live,'inventory'), ['0 initial items','Final inventory unstarted']);
  assert.deepEqual(previewLines({documents:{finalInventory:{items:[]}}},'inventory'), ['0 initial items','0 final items']);
});

test('device labels distinguish browsers and the error report never sends raw record values', () => {
  assert.equal(deviceLabel('Macintosh Chrome/12 Safari','ab9dxx'),'Mac · Chrome · AB9D');
  assert.equal(deviceLabel('iPhone Safari','c9baxx'),'iPhone · Safari · C9BA');
  assert.equal(deviceError(state),null);
  assert.equal(deviceError({phase:'error',teamError:'Security failure for sample name'}),'Team · Access denied');
  assert.ok(!deviceError({phase:'error',error:'record contains sensitive value'}).includes('sensitive'));
});

test('Team previews identify temporary hours separately from regular availability and time off', () => {
  const before = {name:'Pat', availability:{Mon:'Full Day',Tue:'AM'}, time_off:[]};
  const temporary = {id:'t', startDate:'2027-01-04', endDate:'2027-01-18', days:['Mon'],
    slot:'Custom', startTime:'10:15', endTime:'16:30', note:'Training'};
  const after = {...before, availability:{Tue:'AM',Mon:'Full Day',overrides:[temporary]}};
  assert.deepEqual(changedFields(before,after,'team'),['Temporary availability']);
  const lines=previewLines(after,'team');
  assert.ok(lines.includes('1 temporary change'));
  assert.match(lines.at(-1), /2027-01-04.*2027-01-18.*Mon.*10:15am.*4:30pm.*Training/);
  assert.deepEqual(changedFields(before,{...before,availability:{...before.availability,overrides:[]}},'team'),[]);
});
