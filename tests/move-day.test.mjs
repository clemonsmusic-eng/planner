import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/lib/moveDay.ts'], bundle: true, format: 'esm', platform: 'node', write: false,
});
const { publishedMoves, preferredVisit, moveContacts, moveTasks, recordMoveIssue } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=move-day.mjs').toString('base64'));

const today = '2027-01-18', later = '2027-01-19';
const times = { am: '09:00', pm: '13:00' };
function fixture(id, date = today) {
  const entries = [
    { id: 'sort', phaseId: 'phase-3', hours: 3, shift: 'AM', date },
    { id: 'open', phaseId: 'phase-5-2', hours: 4, shift: 'PM', date },
    { id: 'am', phaseId: 'phase-5-1', hours: 8, shift: 'Full Day', date, assignedMember: 'm1' },
    { id: 'helper', phaseId: 'phase-5-1', hours: 8, shift: 'Full Day', date, assignedMember: 'm2' },
  ];
  return {
    id, inputs: { status: 'active', clientName: id, targetMoveDate: '2027-01-20',
      shiftStartTimes: [{ date, phaseId: 'phase-5-1', time: '08:15' }],
      shiftNotes: [{ date, phaseId: 'phase-5-1', note: 'South gate' }],
    },
    schedule: { days:[{date, entries}], suggestedDates:{moveDay:date} },
  };
}

test('Move Day groups actual split shifts in clock order, preserving notes and open roles', () => {
  const current = fixture('A');
  current.schedule.days.unshift(...fixture('A', later).schedule.days);
  const draft = fixture('B');
  draft.inputs.status = 'draft';
  const archived = fixture('C');
  archived.inputs.status = 'archived';
  const noShift = fixture('D');
  noShift.schedule.days[0].entries = noShift.schedule.days[0].entries.slice(0, 1);
  const projects = [draft, current, archived, noShift, { ...current, id:'E', schedule:null }];
  const before = structuredClone(projects);
  const moves = publishedMoves(projects, times);
  assert.deepEqual(moves.map(m => [m.project.id, m.date]), [['A',today],['A',later]]);
  assert.deepEqual(moves[0].shifts.map(s => [s.start, s.note, s.entries.map(e=>e.id)]),
    [['08:15', 'South gate', ['am','helper']], ['13:00', '', ['open']]]);
  assert.equal(moves[0].shifts[0].range, '8:15 AM–4:15 PM');
  assert.equal(moves[1].shifts[0].start, '09:00');
  assert.deepEqual(projects, before);
});

test('Move Day chooses today or the next published move and respects date-specific links', () => {
  const laterJob = fixture('A', later);
  const moves = publishedMoves([laterJob, fixture('B'), fixture('C', '2027-01-04')], times);
  assert.equal(preferredVisit(moves, null, today).project.id, 'B');
  assert.equal(preferredVisit(moves, 'A', today).date, later);
  assert.equal(preferredVisit(moves, 'C', today).project.id, 'C');
  assert.equal(preferredVisit(moves, null, '2027-01-07').date, today);
  assert.equal(preferredVisit(moves, null, today, later).project.id, 'A');
  assert.equal(preferredVisit(moves, 'A', today, today), undefined);
  assert.equal(preferredVisit(moves, 'missing', today), undefined);
});

test('Only linked contacts and project-specific numbers can be dialed, with duplicate phones collapsed', () => {
  const p = fixture('A');
  p.inputs.contacts = [{id:'1',crmId:'movers'}, {id:'2',crmId:'gone'}, {id:'3',details:{name:'Front desk',workPhone:'555-0102 ext. 4'}}];
  const crm = [{id:'movers',name:'Casey',cellPhone:'+1 (555) 555-0101',workPhone:'1 555 555 0101'}, {id:'x',cellPhone:'555-0199'}];
  assert.deepEqual(moveContacts(p,crm).map(c=>c.phones.map(n=>n.href)), [['tel:+15555550101'],['tel:5550102']]);
});

test('Move day issues remain on the reported day and do not change unrelated tasks or re-add repeated IDs', () => {
  const p = fixture('A');
  const template = [{ id:'sec-moveday',name:'Move day',order:1, items:[
    {id:'a',text:'Gate',anchor:'move-day',offsetDays:0,offsetMode:'calendar',owner:'PM'},
    {id:'b',text:'Elevator',anchor:'move-day',offsetDays:0,offsetMode:'calendar',owner:'PM'},
  ]}];
  p.checklist = { itemStates:{a:{done:true,dueDateOverride:null}, b:{done:false,dueDateOverride:later}},customItems:[],excludedItemIds:[] };
  const updated = recordMoveIssue(p,'sec-moveday',today,' Check damage ','custom');
  assert.equal(p.checklist.customItems.length,0);
  p.checklist = updated;
  assert.deepEqual(recordMoveIssue(p,'sec-moveday',today,'Check damage','custom'),updated);
  const tasks = moveTasks(p,template,today);
  assert.equal(tasks.total,2);
  assert.equal(tasks.done,1);
  assert.equal(tasks.groups[0].items[0].text,'Check damage');
  p.schedule.suggestedDates.moveDay=later;
  assert.equal(moveTasks(p,template,today).total,1);
  assert.equal(moveTasks(p,template,later).total,2);
});

test('the Move Day project list skips contacts already shown in the community section', () => {
  const p = fixture('A');
  p.inputs.communityId = 'office';
  p.inputs.contacts = [{id:'1',crmId:'office'}, {id:'2',crmId:'rep'}, {id:'3',details:{name:'Casey'}}, {id:'4',crmId:'sibling'}];
  const crm = [{id:'office',company:'Lake House',contactType:'Community'}, {id:'rep',name:'Casey'}, {id:'sibling',name:'Riley'}];
  const groups = [{id:'office', members:[{contactId:'rep',role:'Coordinator'}], excludedIds:[], coordinatorId:'rep'}];
  assert.deepEqual(moveContacts(p,crm,groups).map(c=>c.id), ['3','4']);
  assert.deepEqual(moveContacts(p,crm).map(c=>c.id), ['2','3','4']);
  assert.equal(p.inputs.contacts.length,4);
});
