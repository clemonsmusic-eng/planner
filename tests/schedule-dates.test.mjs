import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export { generateSchedule } from './src/lib/scheduling';
      export { regenerationPreview, validatePhaseDates, validateScheduleInputs } from './src/lib/scheduleValidation';
      export { PHASE_TEMPLATES } from './src/lib/data';
      export { applyScheduleEdit } from './src/lib/scheduleEdits';
    `,
    resolveDir: process.cwd(),
  }, bundle: true, write: false, format: 'esm', platform: 'node',
});
const { generateSchedule, validateScheduleInputs, validatePhaseDates, regenerationPreview, PHASE_TEMPLATES, applyScheduleEdit } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=schedule-dates.mjs').toString('base64'));

const inputs = {
  moveType: 'Full Move', flexibilityLevel: 'None', earliestStartDate: '2027-01-04', targetMoveDate: '2027-01-22',
  hardDeadline: '', clientTimePreference: 'AM', dateOverrides: [],
  phaseBudgets: { planning: 4, packing: 42, move: 18, dispersals: 0 },
  cleanout: { enabled: false, type: '', startDate: '' }, auction: { enabled: false },
};
const generate = (changes = {}) => generateSchedule({ ...inputs, ...changes }, [], PHASE_TEMPLATES);
const phase = (schedule, id) => schedule.days.flatMap((d) => d.entries.filter((e) => e.phaseId === id));
const move = (phaseId, originalDate, newDate) => ({ phaseId, originalDate, newDate });

test('generation validates dates and budgets before arithmetic, with the inbound exception', () => {
  for (const targetMoveDate of ['', '2027-02-29', '1/15/27', 'invalid']) {
    assert.throws(() => generate({ targetMoveDate }), /valid target move date/i);
  }
  assert.throws(() => generate({ earliestStartDate: '' }), /earliest start/i);
  assert.throws(() => generate({ hardDeadline: '2027-01-21' }), /deadline/i);
  assert.throws(() => generate({ dateOverrides: [{ date: '', shift: 'AM' }] }), /override/i);
  assert.throws(() => generate({ phaseBudgets: {} }), /budgeted hours/i);
  assert.equal(validateScheduleInputs({ ...inputs, moveType: 'Inbound', earliestStartDate: '', phaseBudgets: {} }), null);
  assert.equal(generate({ moveType: 'Inbound', earliestStartDate: '', phaseBudgets: {} }).days.length, 1);
});

test('all budgeted visits must fit, including sort days and the final pack', () => {
  assert.throws(() => generate({ targetMoveDate: '2027-01-05' }), /second visit/i);
  assert.throws(() => generate({ targetMoveDate: '2027-01-11' }), /sort and pack days/i);
  assert.equal(generate().suggestedDates.sortDays.length, 3);
  assert.equal(generate({ targetMoveDate: '2027-01-13', flexibilityLevel: 'Low' }).suggestedDates.moveDay, '2027-01-14');
  assert.throws(() => generate({ targetMoveDate: '2027-01-13', flexibilityLevel: 'Low', hardDeadline: '2027-01-13' }), /sort and pack days/i);
});

test('unused planning hours cannot create packing visits for a move without packing', () => {
  const plan = generate({ phaseBudgets: { planning: 60, packing: 0, move: 12, dispersals: 0 } });
  assert.deepEqual(plan.days.map((d) => d.date), ['2027-01-04', '2027-01-22']);
  assert.equal(plan.suggestedDates.secondVisit, '');
  assert.equal(plan.suggestedDates.finalPackDay, '');
  assert.deepEqual(plan.suggestedDates.sortDays, []);
});

test('final dates include manual moves and enforce project deadlines, cleanout and phase order', () => {
  const phaseDateMoves = [move('phase-5-1', '2027-01-22', '2027-01-25')];
  const schedule = generate({ phaseDateMoves });
  assert.equal(schedule.suggestedDates.moveDay, '2027-01-25');
  assert.match(validatePhaseDates({ ...inputs, hardDeadline: '2027-01-22' }, schedule.days), /deadline/);
  assert.throws(() => generate({ phaseDateMoves, hardDeadline: '2027-01-22' }), /deadline/);
  assert.throws(() => generate({ phaseDateMoves: [move('phase-2', '2027-01-07', '2027-01-26')] }), /follow/i);
  assert.throws(() => generate({
    cleanout: { enabled: true, startDate: '2027-01-20' }, phaseBudgets: { ...inputs.phaseBudgets, dispersals: 12 },
  }), /cleanout/i);
});

test('replay applies moves simultaneously and stops on destination collisions', () => {
  const one = move('phase-3', '2027-01-08', '2027-01-11');
  const two = move('phase-3', '2027-01-11', '2027-01-14');
  assert.throws(() => generate({ phaseDateMoves: [one] }), /overlap/);
  const schedule = generate({ phaseDateMoves: [one, two] });
  assert.deepEqual(schedule.suggestedDates.sortDays, ['2027-01-11', '2027-01-12', '2027-01-14']);
  assert.equal(phase(schedule, 'phase-3').find((e) => e.date === '2027-01-11').shiftId, 'generated:phase-3:2027-01-08');
});

test('explicit hours and per-phase time survive regeneration with no changes to the second crew', () => {
  const schedule = generate();
  const edited = applyScheduleEdit({ id: 'p', inputs, schedule }, { kind: 'setHours', date: '2027-01-04', phaseId: 'phase-1', hours: 5 }, []);
  const next = generate(edited.inputs);
  assert.equal(phase(next, 'phase-1')[0].hours, 5);
  assert.deepEqual(regenerationPreview(edited.schedule, next, edited.inputs), []);
  const changed = generate({ shiftEdits: [{ shiftId: 'generated:phase-5-2:2027-01-22', phaseId: 'phase-5-2', date: '2027-01-22', shift: 'Full Day' }] });
  assert.equal(phase(changed, 'phase-5-1')[0].shift, 'AM');
  assert.equal(phase(changed, 'phase-5-2')[0].shift, 'Full Day');
  assert.match(regenerationPreview(schedule, changed, inputs).join(' '), /PM → 3h Full Day/);
});

test('a hand-added replacement survives the original deletion and preserves an open slot', () => {
  const added = { shiftId: 'replacement', phaseName: 'Replacement', phaseId: 'phase-2', date: '2027-01-07',
    roles: ['Specialist'], entryIds: ['test-slot'], assigned: [null], shift: 'PM', hours: 1 };
  const plan = generate({ removedShifts: [{ ...added, shiftId: 'generated:phase-2:2027-01-07' }], addedShifts: [added] });
  const rows = phase(plan, 'phase-2');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].assignedMember, null);
  assert.equal(rows[0].id, 'test-slot');
  assert.equal(rows[0].hours, 1);
});

test('an edited visit in a vacated slot retains its own hours on regeneration', () => {
  const phaseId = 'phase-3';
  const date = '2027-01-11';
  let project = { inputs, schedule: generate() };
  project = applyScheduleEdit(project, {kind:'removeShift', date, phaseId}, []);
  project = applyScheduleEdit(project, {kind:'moveShift', fromDate:'2027-01-08', toDate:date, phaseId}, []);
  project = applyScheduleEdit(project, {kind:'setHours', date, phaseId, hours:5}, []);
  const entries = phase(generate(project.inputs), phaseId).filter(e=>e.date === date);
  assert(entries.length > 0);
  assert(entries.every(e=>e.hours === 5 && e.shiftId === 'generated:phase-3:2027-01-08'));
});
