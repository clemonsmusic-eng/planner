import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/applyShiftEdit';
      export * from './src/lib/scheduleEdits';
      export { applyImport } from './src/lib/applyImport';
      export { generateSchedule } from './src/lib/scheduling';
      export { PHASE_TEMPLATES } from './src/lib/data';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { applyImport, applyScheduleEdit, applyShiftEdit, scheduleEditIssue, shiftEditIssue, generateSchedule, PHASE_TEMPLATES } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=edits.mjs').toString('base64'));

const team = ['Devon', 'Corey', 'Chris', 'Elliot'].map((name) => ({
  id: name, name, maxHoursPerWeek: 50, timeOff: [],
  availability: Object.fromEntries(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => [d, 'Full Day'])),
  phaseRoles: Object.fromEntries(PHASE_TEMPLATES.map(t => [t.id, ['PM', 'Lead', 'Specialist', 'Assist PM']])),
}));
const moveDay = '2027-01-22';
const generate = inputs => generateSchedule(inputs, team, PHASE_TEMPLATES, []);
const edit = (project, action) => applyScheduleEdit(project, action, team);
const rows = (p, date, phaseId) => p.schedule.days.find(d => d.date === date)?.entries
  .filter(e => !phaseId || e.phaseId === phaseId) ?? [];
function fixture() {
  const inputs = {
    clientName: 'Example', moveType: 'Inbound', flexibilityLevel: 'None', status: 'active',
    targetMoveDate: moveDay, earliestStartDate: '', hardDeadline: '', clientTimePreference: 'AM',
    dateOverrides: [], phaseBudgets: { planning: 0, packing: 0, move: 0, dispersals: 0 },
    cleanout: { enabled: false, type: '', startDate: '' }, auction: { enabled: false },
    shiftNotes: [{ phaseId: 'phase-5-2', date: moveDay, note: 'Keep this note' }],
    shiftStartTimes: [{ phaseId: 'phase-5-2', date: moveDay, time: '14:00' }],
  };
  return { id: 'example', inputs, schedule: generate(inputs) };
}

test('a rejected move cannot edit an occupied phase or partially move a whole day', () => {
  const date = '2027-01-25';
  const p = edit(fixture(), { kind: 'duplicateShift', phaseId: 'phase-5-2', fromDate: moveDay, toDate: date });
  const before = structuredClone(p);
  for (const phaseId of ['phase-5-2', undefined]) {
    const target = { date: moveDay, phaseId };
    const change = { date, shift: 'AM', startTime: '15:00' };
    assert.match(shiftEditIssue(p, target, change), /already/);
    assert.equal(applyShiftEdit(p, target, change, team), p);
    for (const kind of ['moveShift', 'duplicateShift']) {
      assert.equal(edit(p, { kind, fromDate: moveDay, toDate: date, phaseId }), p);
    }
  }
  assert.deepEqual(p, before);
});

test('saving a mixed day unchanged is a no-op, moving it preserves separate times and ids', () => {
  const p = fixture();
  const initial = rows(p, moveDay);
  assert.deepEqual([...new Set(initial.map(e => e.shift))].sort(), ['AM', 'PM']);
  const values = { date: moveDay, shift: initial[0].shift, startTime: null, entryIds: initial.map(e => e.id) };
  assert.equal(applyShiftEdit(p, { date: moveDay }, values, team), p);
  const to = '2027-01-25';
  const next = applyShiftEdit(p, { date: moveDay }, { ...values, date: to }, team);
  assert.deepEqual(rows(next, to), initial.map(e => ({ ...e, date: to })));
  assert.equal(next.inputs.shiftStartTimes[0].date, to);
  assert.equal(next.inputs.shiftNotes[0].date, to);
  assert.equal(next.schedule.suggestedDates.moveDay, to);
  assert.deepEqual(rows({ schedule: generate(next.inputs) }, to).map(e => e.shiftId), initial.map(e => e.shiftId));
  const restored = edit(next, { kind: 'moveShift', fromDate: to, toDate: moveDay });
  assert.deepEqual(restored.inputs.phaseDateMoves, []);
  assert.deepEqual(rows(restored, moveDay), initial);
});

test('a stale editor, locked schedule or invalid fields cannot alter a project', () => {
  const p = fixture();
  const target = { date: moveDay, phaseId: 'phase-5-1' };
  const change = { date: '2027-01-26', shift: 'PM', startTime: '13:00' };
  for (const extra of [{ entryIds: ['stale'] }, { startTime: '27:40' }, { date: '2027-02-30' }]) {
    assert.equal(applyShiftEdit(p, target, { ...change, ...extra }, team), p);
  }
  assert.equal(edit(p, { kind: 'setHours', ...target, hours: NaN }), p);
  p.inputs.scheduleLocked = true;
  assert.match(shiftEditIssue(p, target, change), /Unlock/);
  assert.equal(applyShiftEdit(p, target, change, team), p);
});

test('changing one shift type leaves the sibling and client override untouched', () => {
  const p = fixture();
  const target = { date: moveDay, phaseId: 'phase-5-1' };
  const next = applyShiftEdit(p, target, { date: moveDay, shift: 'Full Day', startTime: null }, team);
  assert.deepEqual(next.inputs.dateOverrides, []);
  assert.deepEqual(next.inputs.shiftStartTimes, p.inputs.shiftStartTimes);
  const rebuilt = { schedule: generate(next.inputs) };
  assert.ok(rows(rebuilt, moveDay, target.phaseId).every(e => e.shift === 'Full Day'));
  assert.ok(rows(rebuilt, moveDay, 'phase-5-2').every(e => e.shift === 'PM'));
});

test('generated edits persist independently across regeneration, moves and deletes', () => {
  const target = { date: moveDay, phaseId: 'phase-5-1' };
  let p = edit(fixture(), { kind: 'setHours', ...target, hours: 5 });
  assert.equal(p.inputs.shiftEdits[0].hours, 5);
  assert.equal(p.inputs.shiftEdits[0].assigned, undefined);
  assert.ok(rows({ schedule: generate(p.inputs) }, moveDay, target.phaseId).every(e => e.hours === 5));
  p = edit(p, { kind: 'addRole', ...target, role: 'Lead' });
  const first = rows(p, moveDay, target.phaseId)[0];
  p = edit(p, { kind: 'assignMember', entryId: first.id, memberId: null, memberName: null });
  p = edit(p, { kind: 'removeRole', entryId: rows(p, moveDay, target.phaseId)[1].id });
  const to = '2027-01-25';
  p = edit(p, { kind: 'moveShift', fromDate: moveDay, toDate: to, phaseId: target.phaseId });
  const roster = entries => entries.map(e => [e.shiftId, e.id, e.role, e.hours, e.assignedMember]);
  assert.deepEqual(roster(rows({ schedule: generate(p.inputs) }, to)), roster(rows(p, to)));
  assert.equal(p.inputs.shiftEdits[0].date, to);
  p = edit(p, { kind: 'removeShift', phaseId: target.phaseId, date: to });
  assert.deepEqual(p.inputs.shiftEdits, []);
  assert.deepEqual(p.inputs.phaseDateMoves, []);
  assert.deepEqual(generate(p.inputs).days.flatMap(d => d.entries).filter(e => e.phaseId === target.phaseId), []);
});

test('manual copies have distinct identities and keep crew, role, note, start and hours', () => {
  const p = fixture();
  const phaseId = 'phase-5-2';
  const date = '2027-01-25';
  const copy = edit(p, { kind: 'duplicateShift', phaseId, fromDate: moveDay, toDate: date });
  assert.notEqual(rows(copy, date)[0].shiftId, rows(p, moveDay, phaseId)[0].shiftId);
  assert.notEqual(rows(copy, date)[0].id, rows(p, moveDay, phaseId)[0].id);
  assert.deepEqual(rows(copy, date).map(e => e.assignedMember), rows(p, moveDay, phaseId).map(e => e.assignedMember));
  assert.equal(copy.inputs.shiftNotes.at(-1).date, date);
  assert.equal(copy.inputs.shiftStartTimes.at(-1).date, date);
  const updated = edit(copy, { kind: 'setHours', date, phaseId, hours: 3.5 });
  assert.deepEqual(rows({ schedule: generate(updated.inputs) }, date), rows(updated, date));
  const removed = edit(updated, { kind: 'removeShift', date, phaseId });
  assert.deepEqual(removed.inputs.shiftNotes, p.inputs.shiftNotes);
  assert.deepEqual(removed.inputs.shiftStartTimes, p.inputs.shiftStartTimes);
  assert.deepEqual(removed.inputs.addedShifts, []);
  assert.deepEqual(rows({ schedule: generate(removed.inputs) }, date), []);
});

test('a hand-added replacement survives regeneration exactly once', () => {
  const p = fixture();
  const phaseId = 'phase-5-2';
  const add = { kind: 'addShift', shift: {
    phaseId, phaseName: 'Move PM', date: moveDay, shift: 'PM', roles: ['Specialist'], assigned: [null], hours: 2,
  } };
  assert.match(scheduleEditIssue(p, add), /already/);
  assert.equal(edit(p, add), p);
  const next = edit(edit(p, { kind: 'removeShift', date: moveDay, phaseId }), add);
  const rebuilt = rows({ schedule: generate(next.inputs) }, moveDay, phaseId);
  assert.equal(rebuilt.length, 1);
  assert.deepEqual(rebuilt, rows(next, moveDay, phaseId));
});

test('schedule imports record the chosen crew and stable ids on manual shifts', () => {
  const p = fixture();
  const date = '2027-01-25';
  const { project } = applyImport(p, [{
    title: 'Moving Day', date, shift: 'AM', hours: 2, note: '', crew: [{ name: 'Elliot', role: 'Specialist' }],
  }], PHASE_TEMPLATES, team);
  const [before] = rows(project, date);
  const [after] = rows({ schedule: generate(project.inputs) }, date);
  assert.equal(after.shiftId, before.shiftId);
  assert.equal(after.id, before.id);
  assert.equal(after.assignedMember, 'Elliot');
});
