import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/lib/calendarShifts.ts'], bundle: true, format: 'esm', platform: 'node', write: false,
});
const { calendarEdit, hourColumns } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=calendar-shifts.mjs').toString('base64'));

const date = '2027-01-12';
const to = '2027-01-13';
const pm = { projectId: 'example', date, phaseId: 'phase-5-2', entryIds: ['pm-1', 'pm-2'] };
function fixture() {
  const row = (id, phaseId, shift) => ({
    id, shiftId: phaseId, phaseId, date, shift, phaseName: 'Move day', role: 'Specialist',
    hours: 4, assignedMember: null, status: 'needs-assignment', warnings: [],
  });
  const project = {
    id: pm.projectId,
    inputs: {
      status: 'active', moveType: 'Inbound', targetMoveDate: date,
      phaseBudgets: { planning: 0, packing: 0, move: 20, dispersals: 0 },
      shiftNotes: [{ date, phaseId: pm.phaseId, note: 'Keep upright' }],
      shiftStartTimes: [{ date, phaseId: pm.phaseId, time: '14:30' }],
    },
    schedule: {
      suggestedDates: {},
      days: [{ date, entries: [row('am', 'phase-5-1', 'AM'), ...pm.entryIds.map(id => row(id, pm.phaseId, 'PM'))] }],
    },
  };
  return { projects: [project], access: { level: 'pm' }, teamMembers: [], scheduleDrafts: {} };
}

test('a calendar drop moves exactly the PM crew, preserving custom hours, start time and notes through a second draft move', () => {
  const state = fixture();
  const base = state.projects[0];
  const before = structuredClone(base);
  const edited = calendarEdit(state, pm, to);
  const [am, moved] = edited.schedule.days;
  assert.deepEqual(am.entries.map(e => e.id), ['am']);
  assert.deepEqual(moved.entries.map(e => [e.id, e.date, e.shift, e.hours]), pm.entryIds.map(id => [id, to, 'PM', 4]));
  assert.equal(edited.inputs.shiftStartTimes[0].time, '14:30');
  state.scheduleDrafts[base.id] = { base, edited };
  const next = calendarEdit(state, { ...pm, date: to }, '2027-01-14');
  assert.equal(next.inputs.shiftNotes[0].date, '2027-01-14');
  assert.equal(next.inputs.shiftStartTimes[0].date, '2027-01-14');
  assert.equal(next.inputs.phaseDateMoves[0].originalDate, date);
  assert.deepEqual(base, before);
});

test('a stale, read-only or invalid drop cannot alter any schedule', () => {
  const state = fixture();
  assert.throws(() => calendarEdit(state, { ...pm, entryIds: ['pm-1'] }, to), /changed/);
  assert.throws(() => calendarEdit(state, { ...pm, entryIds: [] }, to), /Reopen/);
  assert.throws(() => calendarEdit(state, pm, '2027-02-30'), /valid/);
  for (const changes of [{ scheduleLocked: true }, { status: 'archived' }, { status: 'draft' }, { fromCompletedHistory: true }]) {
    const context = fixture();
    Object.assign(context.projects[0].inputs, changes);
    assert.throws(() => calendarEdit(context, pm, to), /read-only/);
  }
  state.access.level = 'team';
  assert.throws(() => calendarEdit(state, pm, to), /read-only/);
});

test('calendar checks conflicts with another private schedule before staging a drag', () => {
  const state = fixture();
  const member = {
    id: 'crew', name: 'Crew', availability: { Tue: 'Full Day', Wed: 'Full Day' },
    phaseRoles: { [pm.phaseId]: ['Specialist'] }, timeOff: [],
  };
  state.teamMembers = [member];
  const entry = state.projects[0].schedule.days[0].entries[1];
  entry.assignedMember = member.id;
  const other = { id: 'other', inputs: { status: 'active' }, schedule: null };
  state.projects.push(other);
  state.scheduleDrafts.other = { base: other, edited: {
    ...other, schedule: { days: [{ date: to, entries: [{ ...entry, date: to }] }] },
  } };
  assert.throws(() => calendarEdit(state, pm, to), /overlapping/);
});

test('overlapping shifts stay reachable and unrelated appointments regain the full column', () => {
  const boxes = [[90, 40], [0, 100], [130, 35], [20, 60]].map(([top, height]) => ({ top, height, item: top }));
  assert.deepEqual(hourColumns(boxes).map(b => [b.top, b.column, b.columns]), [
    [0, 0, 2], [20, 1, 2], [90, 1, 2], [130, 0, 1],
  ]);
});
