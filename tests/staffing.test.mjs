import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/staffing';
      export * from './src/lib/crewMatching';
      export { generateSchedule } from './src/lib/scheduling';
      export { PHASE_TEMPLATES, ALL_ROLES, AVAILABILITY_SLOTS, DEFAULT_LISTS } from './src/lib/data';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { generateSchedule, PHASE_TEMPLATES, ALL_ROLES, AVAILABILITY_SLOTS, DEFAULT_LISTS, staffingSummary, buildExternalBookings,
  reviewStaffing, scheduleTotals, autoAssignCrew, crewOptions } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=staffing.mjs').toString('base64'));

const date = '2027-01-04';
const base = {
  status: 'active', moveType: 'Full Move', flexibilityLevel: 'None', earliestStartDate: date, targetMoveDate: '2027-01-22',
  clientTimePreference: 'AM', phaseBudgets: { planning: 4, packing: 42, move: 18, dispersals: 0 },
  dateOverrides: [], auction: { enabled: false }, cleanout: { enabled: false },
};
const member = (id, role, availability = 'Full Day', extra = {}) => ({
  id, name: id, isPriority: false, maxHoursPerWeek: 40,
  phaseRoles: Object.fromEntries(PHASE_TEMPLATES.map((p) => [p.id, [role]])),
  availability: Object.fromEntries(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => [d, availability])),
  ...extra,
});
const pm = member('pm', 'PM');
const specialist = member('sp', 'Specialist');
function generate(team, changes = {}, bookings = {}) {
  return generateSchedule({ ...base, ...changes }, team, PHASE_TEMPLATES, [], bookings);
}
function entry(id, overrides = {}) {
  return { id, date, phaseId: 'phase-1', role: 'PM', shift: 'AM', hours: 2,
    assignedMember: 'pm', assignedMemberName: 'pm', warnings: [], status: 'assigned', ...overrides };
}
function project(id, entries, inputs = {}) {
  return { id, inputs: { ...base, ...inputs }, schedule: { days: [{ date, entries }] } };
}

test('a flexible visit picks one shared slot even with a split crew', () => {
  const am = member('am', 'PM', 'AM'), evening = member('pmOnly', 'Specialist', 'PM');
  const a = generate([am, evening]).days[0].entries;
  assert.deepEqual(a.map((e) => e.shift), ['AM', 'AM']);
  assert.equal(a[1].assignedMember, null);
  assert.match(a[1].warnings.join(), /unavailable/);
  const b = generate([am, evening, member('later', 'PM', 'PM')]).days[0].entries;
  assert.deepEqual(b.map((e) => e.shift), ['PM', 'PM']);
  assert.deepEqual(b.map((e) => e.assignedMember), ['later', 'pmOnly']);
});

test('overrides respect availability, approved time off, eligibility and fixed start time', () => {
  const dateOverrides = [{ date, shift: 'AM' }];
  const onLeave = { ...pm, timeOff: [{ startDate: date, endDate: date }] };
  const off = member('off', 'PM', 'Unavailable');
  const evening = member('later', 'Specialist', 'PM');
  const result = generate([off, evening, onLeave], { dateOverrides });
  assert(result.days[0].entries.every((e) => !e.assignedMember));
  const override = { phaseId: 'phase-1', date, time: '12:30' };
  const noOverlap = generate([pm, specialist], { dateOverrides, shiftStartTimes: [override] });
  assert(noOverlap.days[0].entries.every((e) => !e.assignedMember));
  const laterLeave = { ...pm, timeOff: [{ startDate: '2027-01-22', endDate: '2027-01-22' }] };
  const locked = generate([laterLeave, specialist]);
  assert.equal(locked.lockedPM, 'pm');
  assert.equal(locked.days.at(-1).entries.find((e) => e.role === 'PM').assignedMember, null);
});

test('actual windows on all active projects block overlaps but allow adjacent shifts', () => {
  const existing = project('later', [entry('old')], {
    shiftStartTimes: [{ date, phaseId: 'phase-1', time: '11:00' }], scheduleLocked: true,
  });
  const inactive = ['draft', 'archived'].map((status) => project(status, [entry(status)], { status }));
  const local = project('here', [entry('self')]);
  const books = buildExternalBookings([existing, ...inactive, local], 'here');
  assert.equal(books.reservations.length, 1);
  const choices = (hours) => crewOptions(entry('proposed', { hours }), [pm], undefined, books);
  assert.equal(choices(2).length, 1);
  assert.equal(choices(2.5).length, 0);
  assert.equal(crewOptions(entry('later', { shift: 'PM' }), [pm], local, books).length, 0);
  assert.equal(crewOptions(entry('pm', { shift: 'PM' }), [pm], undefined, books).length, 1);
  const revised = buildExternalBookings([existing], 'here', { am: '10:00', pm: '14:00' });
  assert.equal(crewOptions(entry('proposed'), [pm], undefined, revised).length, 0);
  assert.equal(reviewStaffing(project('here', [entry('self', { hours: 3 })]), [pm], books)
    .schedule.days[0].entries[0].status, 'conflict');
});

test('manual duplicates, wrong role and time-off selections are marked without mutating the source', () => {
  const before = project('local', [entry('a'), entry('b'), entry('wrong', { assignedMember: specialist.id })]);
  const reviewed = reviewStaffing(before, [pm, specialist]);
  assert.equal(staffingSummary(reviewed.schedule).conflicts, 3);
  assert.equal(before.schedule.days[0].entries[0].status, 'assigned');
  assert.match(reviewed.schedule.days[0].entries[2].warnings[0], /not approved/);
  const onLeave = { ...pm, timeOff: [{ startDate: date, endDate: date }] };
  const pinned = generate([onLeave, specialist], {
    shiftEdits: [{ phaseId: 'phase-1', date, shiftId: 'first', assigned: ['pm', null] }],
  });
  assert.equal(pinned.days[0].entries[0].assignedMember, null);
  assert.match(pinned.days[0].entries[0].warnings[0], /time off/);
});

test('weekly limits combine projects, exclude unrelated weeks and cross New Year correctly', () => {
  const worker = { ...pm, maxHoursPerWeek: 14 };
  const days = ['2026-12-28', '2027-01-04', '2027-01-11'].map((date, i) => ({
    date, entries: [entry(String(i), { date, hours: [9, 8, 10][i] })],
  }));
  const totals = scheduleTotals(days, [worker], 27);
  assert.equal(totals.teamHours[0].scheduledHours, 27);
  assert.equal(totals.teamHours[0].isOverMax, false);
  const other = project('other', [entry('other', { date: '2027-01-01', hours: 6 })]);
  const bookings = buildExternalBookings([other], 'local');
  assert.equal(scheduleTotals(days, [worker], 27, bookings).teamHours[0].isOverMax, true);
  assert.equal(scheduleTotals(days.slice(1), [worker], 18, bookings).teamHours[0].isOverMax, false);
});

test('zero budget and vacant slots are reported separately and consistently', () => {
  const inputs = { ...base, moveType: 'Inbound', phaseBudgets: { planning: 0, packing: 0, move: 0, dispersals: 0 } };
  const schedule = generate([], inputs);
  assert.equal(schedule.status, 'NO BUDGET SET');
  assert.equal(staffingSummary(schedule).open, 5);
  assert.equal(reviewStaffing({ inputs, schedule }, []).schedule.status, 'NO BUDGET SET');
});

test('Add Shift matches scarce roles before general roles and checks other bookings', () => {
  const form = { date, shift: 'AM', phaseId: 'phase-1', roles: ['Specialist', 'PM'],
    teamMembers: [pm, specialist], projects: [], hours: 2 };
  assert.deepEqual(autoAssignCrew(form).assigned.map((m) => m.id), ['sp', 'pm']);
  assert.deepEqual(autoAssignCrew({ ...form, projects: [project('other', [entry('booked')])] }).unfilled, ['PM']);
});

test('Team role and availability selections agree in Add Shift and generation', () => {
  assert.deepEqual(DEFAULT_LISTS.find(l => l.id === 'role').items, ALL_ROLES);
  assert.deepEqual(DEFAULT_LISTS.find(l => l.id === 'availability-block').items, AVAILABILITY_SLOTS);
  const phaseId = 'phase-1';
  for (const role of ALL_ROLES) {
    const worker = member('worker', role);
    assert.equal(crewOptions(entry('check', { role }), [worker], undefined, {}).length, 1);
  }
  for (const availability of AVAILABILITY_SLOTS) {
    const worker = member('worker', 'Specialist', availability);
    worker.phaseRoles[phaseId] = ['Specialist', 'PM'];
    const teamMembers = [worker, specialist];
    const shift = 'AM';
    const expected = availability === 'AM' || availability === 'Full Day' ? worker.id : null;
    const assigned = autoAssignCrew({ date, phaseId, shift, hours: 2, roles: ['PM', 'Specialist'], teamMembers, projects: [] });
    assert.equal(assigned.assigned[0]?.id ?? null, expected);
    const generated = generate(teamMembers, { dateOverrides: [{ date, shift }] });
    assert.equal(generated.days[0].entries.find(e => e.role === 'PM').assignedMember, expected);
    worker.phaseRoles[phaseId] = 'N/A';
    assert.equal(crewOptions(entry('check'), [worker], undefined, {}).length, 0);
  }
});
