import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: 'src/lib', contents: `
    export * from './projectLogistics';
    export { mergeInputDraft, mergeScheduleDraft, planningInputsChanged, workingScheduleState } from './scheduleTransactions';
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const {
  changeRow, contractorPeople, moveContractors, orderedStops, phoneHref, reorderStop,
  contractorAfterEdit, contractorConfirmed, setContractorConfirmation,
  mergeInputDraft, mergeScheduleDraft, planningInputsChanged, workingScheduleState,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=project-logistics.mjs').toString('base64'));

const day = '2027-01-14';
const later = '2027-01-15';
const office = { id: 'crm1', name: 'Robin', company: 'Fast Movers', workPhone: '757 555-0110', email: 'robin+moving@example.test', notes: 'CRM private note' };
const movers = {
  id: 'movers', company: 'Fast Movers', service: 'Moving company', contacts: [
    { id: 'sales', role: 'Sales rep', crmId: null, details: { name: 'Cam', workPhone: '757-555-0101' } },
    { id: 'office', role: 'Executive assistant', crmId: 'crm1' },
    { id: 'driver', role: 'Driver', crmId: null, details: { name: 'Jamie', cellPhone: '+1 (757) 555-0100', workPhone: '+17575550100' } },
  ],
};
const tv = { id: 'tv', date: day, company: 'TV Crew', service: 'TV mounting', contacts: [] };
const stops = [
  { id: 'donate', position: 'after', name: 'Charity' },
  { id: 'family', position: 'between', name: 'Family', date: day },
  { id: 'shop', position: 'before', name: 'Seller' },
  { id: 'storage', position: 'between', name: 'Storage' },
];
const ids = rows => rows.map(r => r.id);

test('contractors keep distinct roles and prefer the driver unless a different person is primary', () => {
  const before = structuredClone(movers);
  const people = contractorPeople(movers, [office]);
  assert.deepEqual(people.map(p => p.role), ['Driver', 'Sales rep', 'Executive assistant']);
  assert.deepEqual(people[0].phones, [{ label: 'Cell', display: '+1 (757) 555-0100', href: 'tel:+17575550100' }]);
  const override = { ...movers, contacts: movers.contacts.map(c => ({ ...c, primary: c.id === 'office' })) };
  assert.deepEqual(ids(contractorPeople(override, [office])), ['office', 'driver', 'sales']);
  assert.deepEqual(movers, before);
});

test('linked contractors use the latest CRM details, hide notes and handle deleted links without reassignment', () => {
  const lookup = crm => contractorPeople(movers, crm).find(c => c.id === 'office');
  const first = lookup([office]);
  assert.equal(first.name, 'Robin');
  assert.equal(first.mailto, 'mailto:robin%2Bmoving@example.test');
  assert.equal(first.phones[0].href, 'tel:7575550110');
  assert.ok(!JSON.stringify(first).includes(office.notes));
  const updated = lookup([{ ...office, workPhone: '757.555.0111', name: 'Morgan' }]);
  assert.equal(updated.name, 'Morgan');
  assert.equal(updated.phones[0].href, 'tel:7575550111');
  const missing = lookup([{ ...office, id: 'different-id' }]);
  assert.equal(missing.missing, true);
  assert.deepEqual(missing.phones, []);
  assert.equal(missing.mailto, undefined);
});

test('phone links preserve international prefixes and omit extensions, invalid numbers and multiple recipients', () => {
  assert.equal(phoneHref(' +44 (20) 7946 0000 ext. 33 '), 'tel:+442079460000');
  assert.equal(phoneHref('757-555-0171 x 204'), 'tel:7575550171');
  assert.equal(phoneHref('757 555 0171 #7'), 'tel:7575550171');
  for (const input of [undefined, '', '123', '1234567890123456', '7575550101,7575550102', 'tel:7575550110']) {
    assert.equal(phoneHref(input), undefined);
  }
  assert.equal(contractorPeople(movers, [{ ...office, email: 'a@example.test?bcc=b@example.test' }]).find(c => c.id === 'office').mailto, undefined);
});

test('providers and stops follow selected dates without hiding undated assignments', () => {
  const contractors = [movers, tv, { ...tv, id: 'disposal', date: later }];
  const project = { inputs: { contractors } };
  assert.deepEqual(ids(moveContractors(project)), ['movers', 'tv', 'disposal']);
  assert.deepEqual(ids(moveContractors(project, day)), ['movers', 'tv']);
  assert.deepEqual(ids(moveContractors(project, later)), ['movers', 'disposal']);
  assert.deepEqual(ids(orderedStops(stops, day)), ['shop', 'family', 'storage', 'donate']);
  assert.deepEqual(ids(orderedStops(stops, later)), ['shop', 'storage', 'donate']);
  assert.deepEqual(moveContractors({ inputs: {} }, day), []);
});

test('route moves stay within their segment and never mutate the saved order', () => {
  const before = structuredClone(stops);
  const changed = reorderStop(stops, 'storage', -1);
  assert.deepEqual(ids(changed), ['shop', 'storage', 'family', 'donate']);
  assert.deepEqual(ids(reorderStop(changed, 'storage', 1)), ids(orderedStops(stops)));
  assert.equal(reorderStop(stops, 'family', -1), stops);
  assert.equal(reorderStop(stops, 'storage', 1), stops);
  assert.equal(reorderStop(stops, 'unknown', 1), stops);
  assert.deepEqual(stops, before);
});

test('adding, editing and removing preserve newly synced rows and ignore harmless JSON key reordering', () => {
  const original = { ...movers, date: undefined };
  const synced = { contacts: structuredClone(movers.contacts), id: movers.id, company: movers.company, service: movers.service };
  const next = { ...original, time: '8am' };
  const current = [synced, tv];
  assert.deepEqual(changeRow([synced], undefined, tv), current);
  assert.deepEqual(changeRow(current, original, next), [next, tv]);
  assert.deepEqual(changeRow(current, original), [tv]);
  assert.deepEqual(current, [synced, tv]);
  assert.equal(current[0].time, undefined);
});

test('stale forms cannot overwrite changed rows, recreate deleted rows or create duplicate IDs', () => {
  const latest = structuredClone(movers);
  latest.contacts[0].details.name = 'Edited elsewhere';
  const edit = { ...movers, notes: 'Use side gate' };
  assert.throws(() => changeRow([latest], movers, edit), /changed/);
  assert.throws(() => changeRow([latest], movers), /changed/);
  assert.throws(() => changeRow([], movers, edit), /changed/);
  assert.throws(() => changeRow([movers], undefined, edit), /changed/);
  assert.throws(() => changeRow([movers], movers, tv), /changed/);
  assert.throws(() => changeRow([{ ...stops[0], name: 'New destination' }], stops[0]), /changed/);
});

test('logistics survive input edits and private draft publication without changing the original schedule or locks', () => {
  const initial = {
    id: 'job', inputs: { status: 'active', isLocked: true, targetMoveDate: day },
    schedule: { days: [{ date: day, entries: [{ id: 'shift', hours: 4 }] }] },
  };
  const draft = structuredClone(initial);
  draft.schedule.days[0].entries[0].hours = 8;
  const current = { ...initial, inputs: { ...initial.inputs, contractors: [movers], extraStops: stops }, documents: { furniture: ['chair'] } };
  const snapshot = structuredClone(current);
  assert.equal(planningInputsChanged(initial.inputs, current.inputs), false);
  const input = mergeInputDraft(initial.inputs, { ...initial.inputs, roomNumber: '8C' }, current.inputs);
  assert.deepEqual(input, { ...current.inputs, roomNumber: '8C' });
  const working = workingScheduleState({ access: { level: 'admin' }, projects: [current], scheduleDrafts: { job: { base: initial, edited: draft } } });
  assert.deepEqual(working.projects[0].inputs.contractors, [movers]);
  assert.deepEqual(working.projects[0].inputs.extraStops, stops);
  const published = mergeScheduleDraft(initial, draft, current);
  assert.deepEqual(published.schedule, draft.schedule);
  assert.deepEqual(published.inputs, current.inputs);
  assert.deepEqual(published.documents, current.documents);
  assert.deepEqual(current, snapshot);
});

const times = { am: '08:00', pm: '13:00' };
const bookingProject = () => ({
  id: 'test', inputs: { status: 'active', contractors: structuredClone([movers, tv]) },
  schedule: { days: [day, later].map(date => ({ date, entries: [
    { phaseId: 'phase-5-1', shift: 'Full Day', hours: 9 },
    { phaseId: 'phase-5-2', shift: 'PM', hours: 4 },
  ] })) },
});

test('only explicit confirmation sets a timestamp, undo clears it, and stale decisions are rejected', () => {
  const p = bookingProject();
  const before = structuredClone(p);
  assert.ok(!contractorConfirmed(movers, p, times));
  const forged = { ...movers, confirmedAt: '2027-01-01T15:30:00Z', confirmedSchedule: '[]' };
  assert.deepEqual(contractorAfterEdit(undefined, forged), movers);
  assert.deepEqual(contractorAfterEdit(movers, forged), movers);
  const [confirmed, other] = setContractorConfirmation(p, movers, true, times);
  assert.equal(confirmed.confirmedAt, new Date(confirmed.confirmedAt).toISOString());
  assert.ok(contractorConfirmed(confirmed, p, times));
  assert.deepEqual(p, before);
  assert.deepEqual(other, tv);
  p.inputs.contractors = [confirmed, tv];
  assert.deepEqual(setContractorConfirmation(p, confirmed, true, times), [confirmed, tv]);
  assert.throws(() => setContractorConfirmation(p, movers, true, times), /changed/);
  assert.deepEqual(setContractorConfirmation(p, confirmed, false, times), [movers, tv]);
  p.inputs.contractors = [tv];
  assert.throws(() => setContractorConfirmation(p, confirmed, false, times), /changed/);
});

test('one service covers its exact booking, independent of other services from the same company', () => {
  const p = bookingProject();
  const other = { ...movers, id: 'separate', date: day, time: '8 am' };
  p.inputs.contractors.push(other);
  const result = setContractorConfirmation(p, other, true, times);
  assert.deepEqual(result.slice(0, 2), [movers, tv]);
  assert.equal(result[2].confirmedSchedule, undefined);
  p.schedule.days = [];
  assert.ok(contractorConfirmed(result[2], p, times));
  for (const confirmedAt of [undefined, 'bad', '2027-01-05', '2027-02-31T12:00:00Z']) {
    assert.ok(!contractorConfirmed({ ...result[2], confirmedAt }, p, times));
  }
});

test('all-day confirmations follow published dates and time windows, ignoring crew and sort order', () => {
  const p = bookingProject();
  const [row] = setContractorConfirmation(p, movers, true, times);
  p.inputs.contractors[0] = row;
  const current = () => contractorConfirmed(row, p, times);
  p.schedule.days.reverse();
  const visit = p.schedule.days[0];
  visit.entries.reverse();
  visit.entries.push({ ...visit.entries[0], assignedMember: 'extra', shiftId: 'separate' });
  visit.entries.push({ phaseId: 'phase-6', shift: 'AM', hours: 2 });
  assert.ok(current());
  assert.ok(!contractorConfirmed(row, p, { ...times, am: '08:30' }));
  p.inputs.shiftStartTimes = [{ date: visit.date, phaseId: 'phase-5-1', time: '07:00' }];
  assert.ok(!current());
  p.inputs.shiftStartTimes = [];
  visit.entries[1].hours = 6;
  assert.ok(!current());
  visit.entries[1].hours = 9;
  assert.ok(current());
  visit.date = '2027-01-23';
  assert.ok(!current());
  const [renewed] = setContractorConfirmation(p, row, true, times);
  assert.ok(contractorConfirmed(renewed, p, times));
  assert.notEqual(renewed.confirmedSchedule, row.confirmedSchedule);
  p.schedule.days.pop();
  assert.ok(!contractorConfirmed(renewed, p, times));
});

test('material booking edits clear confirmation while notes, harmless formatting and contact ordering retain it', () => {
  const p = bookingProject();
  const [row] = setContractorConfirmation(p, movers, true, times);
  const changed = (edit) => {
    const next = structuredClone(row);
    edit(next);
    return contractorAfterEdit(row, next);
  };
  for (const edit of [
    c => c.company = 'Other Movers', c => c.service = 'Crating', c => c.date = day, c => c.time = '9 am',
    c => c.contacts.shift(), c => c.contacts[1].crmId = 'new-link', c => c.contacts[2].role = 'Manager',
    c => c.contacts[0].details.workPhone = '757-555-0101 x 3', c => c.contacts[0].details.name = 'Someone',
    c => c.contacts[0].primary = true, c => c.contacts[2].details.email = 'new@example.test',
  ]) {
    const next = changed(edit);
    assert.equal(next.confirmedAt, undefined);
    assert.equal(next.confirmedSchedule, undefined);
  }
  const kept = changed(c => {
    c.notes = 'Ask for directions';
    c.contacts[0].details.workPhone = '(757) 555-0101';
    c.contacts.reverse();
    c.company = '  FAST  Movers  ';
  });
  assert.equal(kept.confirmedAt, row.confirmedAt);
  assert.ok(contractorConfirmed(kept, p, times));
});

test('a linked Do not contact flag hides contractor numbers, email, and tap actions only for that contact', () => {
  const people = contractorPeople(movers, [office], [{ id: office.id, status: 'Do not contact' }]);
  const blocked = people.find(p => p.id === 'office');
  assert.equal(blocked.blocked, true);
  assert.deepEqual(blocked.phones, []);
  assert.deepEqual(blocked.manual, []);
  assert.equal(blocked.email, '');
  assert.equal(blocked.mailto, undefined);
  assert.ok(people.find(p => p.id === 'driver').phones.length);
});
