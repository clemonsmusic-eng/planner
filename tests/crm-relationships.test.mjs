import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/crmDirectory';
      export * from './src/lib/crmRelationships';
      export * from './src/lib/contacts';
      export { outreachRecipients } from './src/lib/outreach';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { contactMetrics, createRelationship, completeFollowUp, directoryRows, linkedCounts, cleanView,
  lastInteraction, possibleMatches, followUpTiming, contactHistory, validDate,
  projectContactLinks, projectsUsingContact, outreachRecipients } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=crm-relationships.mjs').toString('base64'));

const today = '2026-12-28';
const office = { id: 'office', company: 'West Park', contactType: 'Community', workPhone: '(555) 010-0099 ext 101' };
const rep = { id: 'rep', company: 'West Park', name: 'Mel West', contactType: 'Coordinator', cellPhone: '+1 555.010.0099' };
const contact = { id: 'contact', company: 'North Park', name: 'Rae Carter', contactType: 'Mover', email: 'rae@example.com' };
const inactive = { id: 'inactive', company: 'Bee Brook', contactType: 'Community' };
const contacts = [office, rep, contact, inactive];
const note = { id: '1', date: '2026-12-26', kind: 'Note', note: 'No parking' };
const call = { id: '2', date: '2026-12-20', kind: 'Call', note: 'Reviewed timing' };
const visit = { id: '3', date: '2026-12-17', kind: 'Visit', note: 'Walkthrough' };
const rows = [
  { ...createRelationship('rep'), followUpDate: '2027-01-02', followUpNote: 'Discuss timing', activities: [note, call, visit] },
  { ...createRelationship('contact'), followUpDate: today, status: 'Active', activities: [visit] },
  { ...createRelationship('office'), followUpDate: '2026-12-01', status: 'Active' },
  { ...createRelationship('inactive'), followUpDate: today, status: 'Do not contact', activities: [note] },
];
const metrics = contactMetrics(contacts, rows);
const ids = (opts) => directoryRows(contacts, new Map(), { ...cleanView, ...opts }, metrics, today).map(c => c.id);

test('follow-up dates are local calendar days and the next week excludes today', () => {
  assert.equal(validDate('2026-02-29'), false);
  assert.equal(validDate('2028-02-29'), true);
  assert.equal(followUpTiming('2026-12-27', today), 'overdue');
  assert.equal(followUpTiming(today, today), 'today');
  assert.equal(followUpTiming('2027-01-04', today), 'soon');
  assert.equal(followUpTiming('2027-01-05', today), 'later');
  assert.equal(followUpTiming('', today), '');
});

test('reminder views exclude do-not-contact even when a stale date is present', () => {
  assert.deepEqual(ids({ view: 'today' }), ['contact']);
  assert.deepEqual(ids({ view: 'overdue' }), ['office']);
  assert.deepEqual(ids({ view: 'soon' }), ['rep']);
  assert.deepEqual(ids({ view: 'scheduled', relationship: 'Active', type: 'Community' }), ['office']);
  assert.deepEqual(ids({ relationship: 'Do not contact' }), ['inactive']);
  assert.deepEqual(ids({ relationship: 'Unset' }), ['rep']);
  assert.deepEqual(ids({ view: 'scheduled', relationship: 'Do not contact' }), []);
});

test('relationship columns sort real dates with missing entries last, ignoring notes for last contact', () => {
  assert.deepEqual(ids({ sort: 'lastInteraction', descending: true }), ['rep', 'contact', 'inactive', 'office']);
  assert.deepEqual(ids({ sort: 'lastInteraction' }), ['contact', 'rep', 'inactive', 'office']);
  assert.deepEqual(ids({ sort: 'followUpDate', descending: true }), ['rep', 'contact', 'office', 'inactive']);
  assert.deepEqual(ids({ sort: 'relationship' }), ['contact', 'office', 'inactive', 'rep']);
});

test('completion keeps the due date and reason in a note once, preserving the last real interaction', () => {
  const original = rows[0];
  const result = completeFollowUp(original, today);
  assert.equal(result.followUpDate, '');
  assert.equal(result.followUpNote, '');
  assert.equal(result.activities.length, original.activities.length + 1);
  assert.equal(result.activities[0].kind, 'Note');
  assert.equal(result.activities[0].date, today);
  assert.match(result.activities[0].note, /Jan 2, 2027.*Discuss timing/);
  assert.equal(lastInteraction(result), call.date);
  assert.equal(completeFollowUp(result, today), result);
  assert.equal(original.followUpDate, '2027-01-02');
});

test('possible duplicates use importer matching and exclude the contact itself', () => {
  assert.deepEqual(ids({ view: 'duplicates' }).sort(), ['office', 'rep']);
  assert.deepEqual(possibleMatches(office, contacts), [{ contact: rep, field: 'phone' }]);
  assert.deepEqual(possibleMatches({ id: 'draft', email: ' Rae@Example.com ' }, contacts), [{ contact, field: 'email' }]);
  assert.deepEqual(possibleMatches({ ...rep, cellPhone: '' }, contacts), []);
  const single = { ...office, cellPhone: office.workPhone };
  assert.equal(contactMetrics([single], []).get(single.id).duplicate, false);
});

test('community history includes repeat moves, direct links and confirmed calendar dates without counting a project twice', () => {
  const projects = [
    { id: 'one', inputs: { clientName: 'First', status: 'archived', community: 'West Park', targetMoveDate: '2026-05-20',
      contacts: [{ crmId: 'office' }, { crmId: 'office' }, { crmId: 'rep' }] } },
    { id: 'two', inputs: { clientName: 'Second', status: 'active', community: ' west   PARK ' },
      schedule: { days: ['2027-01-05','2027-01-05','2027-01-06'].map(date => ({ date, entries: [{ phaseId: 'phase-5-1' }] })) } },
    { id: 'three', inputs: { status: 'draft', community: 'Elsewhere', contacts: [{ crmId: 'rep' }] } },
  ];
  const history = ['2026-05-21', '2026-06-30'].map((date, i) => ({ id: 'move' + i, project_id: i ? null : 'one',
    crm_id: 'office', first_name: 'Robin', last_name: 'West', community: 'West Park', move_date: date }));
  const result = contactHistory(office, projects, contacts, history);
  assert.deepEqual(result.active.map(p => p.dates), [['2027-01-05', '2027-01-06']]);
  assert.deepEqual(result.archived.map(m => m.date), ['2026-06-30', '2026-05-21']);
  assert.equal(result.archived[1].projectId, 'one');
  const staff = contactHistory(rep, projects, contacts, history);
  assert.deepEqual(staff.active.map(p => p.project.id), ['three']);
  assert.equal(staff.archived.length, 1);
  assert.equal(linkedCounts(projects, contacts).get('office'), 2);
  assert.equal(linkedCounts(projects, contacts).get('rep'), 2);
});

test('multiple contractor roles count once per project and expose linked jobs before CRM deletion', () => {
  const provider = { company: 'North Park', service: 'Moving', contacts: [
    { id: 'sales', role: 'Sales rep', crmId: 'contact' },
    { id: 'lead', role: 'Driver', crmId: 'contact', primary: true },
    { id: 'local', role: 'Office', crmId: null, details: { name: rep.name } },
  ] };
  const active = { id: 'active', inputs: { clientName: 'Active project', contractors: [provider] } };
  const archived = { id: 'past', inputs: { clientName: 'Past project', status: 'archived', community: 'West Park',
    contacts: [{ crmId: 'contact' }], contractors: [{ ...provider, date: '2026-04-15' }] } };
  const unrelated = { id: 'other', inputs: { contractors: [{ company: 'North Park', contacts: [] }] } };
  const projects = [active, archived, unrelated];
  assert.deepEqual(projectContactLinks(active.inputs), provider.contacts);
  const counts = linkedCounts(projects, contacts);
  assert.equal(counts.get('contact'), 2);
  assert.equal(counts.has('rep'), false);
  assert.deepEqual(projectsUsingContact(projects, 'contact'), [active, archived]);
  assert.deepEqual(projectsUsingContact(projects, 'rep'), []);
  assert.deepEqual(directoryRows(contacts, counts, { ...cleanView, view: 'linked' }).map(c => c.id).sort(), ['contact', 'office']);
  const history = contactHistory(contact, projects, contacts, []);
  assert.deepEqual(history.active.map(row => row.project.id), ['active']);
  assert.deepEqual(history.archived.map(row => row.projectId), ['past']);
  assert.deepEqual(history.roles.get('active'), ['North Park · Moving · Sales rep', 'North Park · Moving · Driver']);
  assert.match(history.roles.get('past')[1], /Driver · Apr 15, 2026/);
});

test('linking a contractor does not add them to client outreach or to the family list', () => {
  const provider = { company: 'North Park', service: 'Crating', contacts: [{ role: 'Owner', crmId: 'contact' }] };
  const project = { id: 'past', inputs: { status: 'archived', contractors: [provider], contacts: [{ crmId: 'rep' }] } };
  const crm = [rep, { ...contact, contactType: 'Daughter' }];
  assert.deepEqual(outreachRecipients(project, crm, new Set()).map(row => row.details.name), [rep.name]);
  const result = contactHistory(contact, [project], crm, []);
  assert.deepEqual(result.archived[0].contacts, []);
  project.inputs.contractors = [];
  assert.deepEqual(projectsUsingContact([project], contact.id), []);
  assert.equal(linkedCounts([project], crm).has(contact.id), false);
  assert.deepEqual(contactHistory(contact, [project], crm, []).archived, []);
});
