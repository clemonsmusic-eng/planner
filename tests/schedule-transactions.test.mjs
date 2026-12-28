import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/scheduleTransactions';
      export { PHASE_TEMPLATES } from './src/lib/data';
      export { applyScheduleEdit } from './src/lib/scheduleEdits';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { prepareSchedules, mergeInputDraft, mergeScheduleDraft, checkedEdit, samePlanningState, PHASE_TEMPLATES, applyScheduleEdit } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=schedule-transactions.mjs').toString('base64'));

function project(id) {
  return {id, inputs: {
    clientName:id, status: 'active', moveType: 'Inbound', targetMoveDate: '2027-01-11',
    phaseBudgets: {planning:0, packing:0, move:0, dispersals:0},
    dateOverrides: [], auction:{enabled:false}, cleanout:{enabled:false},
  }, schedule:null};
}
const teamMembers = Array.from({length:5}, (_, i) => ({
  id:'m'+i, name:'Crew '+i, maxHoursPerWeek:40, availability:{Mon:'Full Day'},
  phaseRoles: Object.fromEntries(PHASE_TEMPLATES.map(t=>[t.id,['PM','Assist PM','Specialist','Lead']])),
}));
const state = (...projects) => ({projects, teamMembers, phaseTemplates:PHASE_TEMPLATES, lists:[], scheduleDrafts:{}});
const first = project('first'), second = project('second');
const assigned = p => p.schedule.days.flatMap(d=>d.entries.map(e=>e.assignedMember)).filter(Boolean);
const [base] = prepareSchedules(state(first), first.id).changes;
test('a batch reserves each generated job before planning the next and respects locked jobs', () => {
  const source = state(first,second);
  const {changes, preview} = prepareSchedules(source,'first',undefined,true);
  assert.equal(assigned(changes[0]).length,5);
  assert.equal(assigned(changes[1]).length,0);
  assert.equal(preview.length,2);
  assert.equal(first.schedule,null);
  const locked = {...base, inputs:{...base.inputs,scheduleLocked:true}};
  const again = prepareSchedules(state(second, locked), 'second', undefined, true);
  assert.equal(again.changes.length,1);
  assert.equal(assigned(again.changes[0]).length,0);
  assert.throws(()=>prepareSchedules(state(locked),'first'),/Unlock/);
});
test('a failed batch never clears the original schedule or applies the lock', () => {
  const broken = project('broken');
  broken.inputs.targetMoveDate='';
  const source = state(base,broken);
  const snapshot = structuredClone(source);
  assert.throws(()=>prepareSchedules(source,base.id,{...base.inputs,isLocked:true},true),/valid target/);
  assert.deepEqual(source,snapshot);
  assert(samePlanningState(source,snapshot));
  source.projects[1].inputs.targetMoveDate='2027-01-12';
  assert(!samePlanningState(source,snapshot));
});
test('a draft changes only schedule data and detects new locks or concurrent calendar edits', () => {
  const draft = applyScheduleEdit(base,{kind:'setNote', date:base.inputs.targetMoveDate,phaseId:'phase-5-1',note:'Side door'}, teamMembers);
  const current = {...base, documents:{inventory:['Lamp']}, checklist:{done:true},
    inputs:{...base.inputs, roomNumber:'09B',loggedHours:[{memberId:'m0',hours:6}]}};
  const result = mergeScheduleDraft(base,draft,current);
  assert.equal(result.inputs.shiftNotes[0].note,'Side door');
  assert.equal(result.inputs.roomNumber,'09B');
  assert.deepEqual(result.inputs.loggedHours,current.inputs.loggedHours);
  assert.deepEqual(result.documents,current.documents);
  assert.deepEqual(result.checklist,current.checklist);
  assert.throws(()=>mergeScheduleDraft(base,draft,{...current,inputs:{...current.inputs,scheduleLocked:true}}),/locked/);
  assert.throws(()=>mergeScheduleDraft(base,draft,{...current,schedule:null}),/changed/);
  const open = state(base);
  open.scheduleDrafts[base.id] = {base,edited:draft};
  assert.throws(()=>prepareSchedules(open,base.id),/draft/);
});
test('input edits merge new shift notes and reject a competing edit to the same field', () => {
  const draft = {...first.inputs,roomNumber:'321'};
  const current = {...first.inputs,shiftNotes:[{note:'changed elsewhere'}]};
  assert.deepEqual(mergeInputDraft(first.inputs,draft,current),{...current,roomNumber:'321'});
  assert.throws(()=>mergeInputDraft(first.inputs,draft,{...current,roomNumber:'100'}),/Another edit/);
});
test('a manual double booking or phase after its deadline cannot be committed', () => {
  const [a,b] = base.schedule.days[0].entries;
  const conflict = applyScheduleEdit(base,{kind:'assignMember',entryId:b.id,memberId:a.assignedMember,memberName:a.assignedMemberName},teamMembers);
  assert.throws(()=>checkedEdit(state(base),base,conflict),/crew conflicts/);
  const shifted = applyScheduleEdit(base,{kind:'moveShift',fromDate:'2027-01-11',toDate:'2027-01-18'},teamMembers);
  assert.throws(()=>checkedEdit(state(base),base,{...shifted,inputs:{...shifted.inputs,hardDeadline:'2027-01-12'}}),/deadline/);
});
