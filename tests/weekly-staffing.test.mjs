import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/lib/weeklyStaffing.ts'], bundle: true, format: 'esm', platform: 'node', write: false,
});
const { weeklyStaffing, weekDates } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=weekly-staffing.mjs').toString('base64'));

const monday = '2026-12-28', sunday = '2027-01-03';
function member(id, extras = {}) {
  return { id, name: id, maxHoursPerWeek: 40, minHoursPerWeek: 0, phaseRoles: { 'phase-1': ['PM'] },
    availability: Object.fromEntries(['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day => [day, 'Full Day'])), ...extras };
}
function project(id, visits, inputs = {}) {
  const days = visits.map(([date, assignedMember = 'Alex', hours = 4, shift = 'AM'], i) => ({
    date, entries: [{ id: 'role-' + i, date, phaseId: 'phase-1', phaseName: 'Visit', shift, hours,
      assignedMember, role: 'PM', warnings: [], status: 'assigned' }],
  }));
  return { id, inputs: { status: 'active', clientName: id, ...inputs }, schedule: { days } };
}
function roster(projects, teamMembers = [member('Alex')]) {
  return { projects, teamMembers, scheduleDrafts: {}, access: { level: 'pm' }, shiftTimes: { am: '09:00', pm: '13:00' } };
}
function draft(p, visits) {
  return { base: p, edited: project(p.id, visits) };
}

test('staffing weeks run Sunday through Saturday across New Year and daylight saving', () => {
  assert.deepEqual(weekDates('2027-01-02'), ['2026-12-27', monday, '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(weekDates(sunday)[0], sunday);
  assert.deepEqual(weekDates('2027-03-14'), ['2027-03-14','2027-03-15','2027-03-16','2027-03-17','2027-03-18','2027-03-19','2027-03-20']);
});

test('only active work counts, vacant roles stay separate, overtime and individual limits differ', () => {
  const state = roster([
    project('week', weekDates(monday).slice(1, 6).map(d => [d, 'Alex', 8.5, 'Full Day'])),
    project('next', [[sunday, 'Alex', 7]]),
    project('open', [[monday, null, 2.5]]),
    project('locked', [[monday, 'Ben', 5]], { scheduleLocked: true }),
    project('inactive', [[monday, 'Alex']], { status: 'archived' }),
    project('lead', [[monday, 'Alex']], { status: 'draft' }),
  ], [member('Alex', { maxHoursPerWeek: 45 }), member('Ben', { maxHoursPerWeek: 4 }), member('Casey', { minHoursPerWeek: 8 })]);
  const week = weeklyStaffing(state, monday);
  assert.equal(week.projectCount, 3);
  assert.equal(week.scheduledHours, 47.5);
  assert.equal(week.openCount, 1);
  assert.equal(week.openHours, 2.5);
  assert.equal(week.conflictCount, 0);
  assert.equal(week.overtimeHours, 2.5);
  assert.deepEqual(week.people.map(p => [p.hours, p.overMax, p.belowMin, p.overtime]),
    [[42.5, false, false, 2.5], [5, true, false, 0], [0, false, true, 0]]);
});

test('staffing rechecks clock windows, missing people and inclusive time off against the current roster', () => {
  const state = roster([
    project('afternoon', [[monday, 'Alex', 2, 'PM']]),
    project('morning', [[monday, 'Alex', 2]], { shiftStartTimes: [{ date: monday, phaseId: 'phase-1', time: '11:30' }] }),
    project('time off', [['2027-01-01', 'Ben']]),
    project('orphan', [['2027-01-02', 'Former']]),
  ], [member('Alex'), member('Ben', { timeOff: [{ startDate: '2026-12-31', endDate: '2027-01-01' }] })]);
  const week = weeklyStaffing(state, monday);
  assert.equal(week.conflictCount, 4);
  assert.equal(week.openCount, 0);
  assert.deepEqual(week.people[0].days[1].shifts.map(s => s.time), ['11:30 AM–1:30 PM', '1:00 PM–3:00 PM']);
  assert.match(week.issues[0].warnings[0], /overlap/);
  assert.match(week.issues[2].warnings[0], /time off/);
  assert.match(week.issues[3].warnings[0], /roster/);
  assert.deepEqual(week.people[1].days.slice(4).map(d => d.availability), ['Time off', 'Time off', 'Full Day']);
  assert.equal(state.projects[0].schedule.days[0].entries[0].status, 'assigned');
});

test('private previews replace published bookings, including moves across weeks, without altering the originals', () => {
  const current = project('current', [[monday]]);
  const next = project('next', [[sunday]]);
  const fresh = { ...project('fresh', []), schedule: null };
  const state = roster([current, next, fresh]);
  state.scheduleDrafts = {
    current: draft(current, [[sunday]]), next: draft(next, [[monday, 'Alex', 2]]),
    fresh: draft(fresh, [[monday, 'Alex', 1]]),
  };
  const preview = weeklyStaffing(state, monday, true);
  assert.equal(preview.scheduledHours, 3);
  assert.deepEqual(preview.issues.map(a => a.projectId), ['fresh', 'next']);
  assert(preview.issues.every(a => a.draft));
  const published = weeklyStaffing(state, monday);
  assert.equal(published.scheduledHours, 4);
  assert.equal(published.issues.length, 0);
  assert.equal(published.people[0].days[1].shifts[0].draft, false);
  const readOnly = weeklyStaffing({ ...state, access: { level: 'team' } }, monday, true);
  assert.equal(readOnly.scheduledHours, 4);
  assert.equal(readOnly.drafts.length, 0);
});

test('batch review includes active unlocked drafts across weeks and excludes locked or inactive projects', () => {
  const state = roster([project('current', [[monday]]), project('next', [[sunday]]),
    project('locked', [[sunday]], { scheduleLocked: true }), project('archive', [], { status: 'archived' }),
    project('lead', [], { status: 'draft' })]);
  for (const p of state.projects) state.scheduleDrafts[p.id] = draft(p, [[sunday]]);
  const preview = weeklyStaffing(state, monday, true);
  assert.equal(preview.projectCount, 0);
  assert.deepEqual(preview.reviewIds, ['current', 'next']);
  assert.deepEqual(preview.drafts.map(p => p.id), ['current', 'next', 'locked']);
});

test('weekly staffing marks only effective temporary days and shows time off first', () => {
  const alex = member('Alex', { timeOff: [{ startDate: '2026-12-30', endDate: '2026-12-30' }] });
  alex.availability.overrides = [{
    id: 'partial', startDate: monday, endDate: '2027-01-01',
    days: ['Mon', 'Wed', 'Fri'], slot: 'PM', note: 'private note',
  }];
  const state = roster([], [alex]);
  const { days } = weeklyStaffing(state, monday).people[0];
  assert.deepEqual(days.map(day => day.availability), ['Full Day', 'PM', 'Full Day', 'Time off', 'Full Day', 'PM', 'Full Day']);
  assert.deepEqual(days.filter(day => day.temporary).map(day => day.date), [monday, '2027-01-01']);
  assert.doesNotMatch(JSON.stringify(days), /private note/);
  assert(weeklyStaffing(state, sunday).people[0].days.every(day => !day.temporary && day.availability === 'Full Day'));
});

test('custom hours flag affected shifts while preserving published bookings and draft review', () => {
  const alex = member('Alex');
  alex.availability.overrides = [{
    id: 'hours', startDate: monday, endDate: monday, slot: 'Custom', startTime: '12:30', endTime: '16:45',
  }];
  const job = project('job', [[monday, 'Alex', 3, 'AM']]);
  const state = roster([job], [alex]);
  state.scheduleDrafts.job = draft(job, [[monday, 'Alex', 3, 'PM']]);
  const week = weeklyStaffing(state, monday);
  const day = week.people[0].days[1];
  assert.equal(day.availability, 'Custom');
  assert.match(day.availabilityText, /12:30.*4:45/);
  assert.equal(day.temporary, true);
  assert.equal(week.conflictCount, 1);
  assert.equal(week.openCount, 0);
  assert.equal(week.scheduledHours, 3);
  assert.equal(weeklyStaffing(state, monday, true).conflictCount, 0);
  assert.equal(job.schedule.days[0].entries[0].status, 'assigned');
});
