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
