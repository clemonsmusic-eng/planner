import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['./src/lib/plannerSearch.ts'],
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { plannerSearchIndex, searchPlanner } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=planner-search.mjs').toString('base64'));

const community = { id: 'park', contactType: 'Community', company: 'West Park', address: '112 Bay Road' };
const east = { id: 'east', contactType: 'Community', company: 'East Beach' };
const mel = { id: 'mel', name: 'Mél O’Neil', contactType: 'Nurse', company: 'Harbor Partners',
  email: 'mel@harbor.example', workPhone: '(555) 222-9393', notes: 'confidential' };
const twin = { ...mel, id: 'twin', email: 'other@harbor.example', workPhone: '555-222-0000' };
const crmContacts = [community, east, mel, twin];
const communityGroups = [
  { id: 'park', members: [{ contactId: 'mel', role: 'Move-in lead' }], coordinatorId: 'mel', excludedIds: [] },
  { id: 'east', members: [{ contactId: 'mel', role: 'Activities director' }], excludedIds: [] },
];
const project = { id: 'park', inputs: {
  status: 'active', clientName: 'Pat Hall', projectName: 'South move', community: 'West Park', roomNumber: '301',
  targetMoveDate: '2027-01-28', destinationAddress: '141 Blossom Lane',
  contacts: [{ crmId: 'mel' }, { crmId: 'mel' }, { details: { name: 'Local helper', cellPhone: '555.198.0002' } }],
  contractors: [{ company: 'Dune', service: 'Piano', contacts: [{ role: 'Driver', details: { name: 'Ari' } }] }],
  extraStops: [{ name: 'Freight', address: '9 Bridge St', phone: '555-189-2040' }], specialNotes: 'sensitive',
} };
const projects = [project, { id: 'draft', inputs: { status: 'draft', clientName: 'Proposed' } },
  { id: 'past', inputs: { status: 'archived', clientName: 'Previous', community: 'East Beach' } },
  { id: 'other', inputs: { clientName: 'Another PM' } }];

function search(level, custom = {}) {
  const index = plannerSearchIndex({ projects, crmContacts, communityGroups,
    crmRelationships: [{ id: 'mel', status: 'Do not contact' }], access: { level }, ...custom },
    p => p.id !== 'other');
  return query => searchPlanner(index, query);
}

test('Team can find only active projects with public project labels and community', () => {
  const find = search('team');
  assert.deepEqual(find('South move'), [{ id: 'park', kind: 'active', title: 'Pat Hall', detail: 'West Park' }]);
  assert.equal(find('Another PM')[0].kind, 'active');
  for (const privateField of ['Blossom', 'Mel', 'coordinator', '301', '2027', 'Proposed', 'Previous',
    'East Beach', 'Local helper', 'Dune', 'Freight', '5552229393', 'Ari', 'Nurse']) {
    assert.deepEqual(find(privateField), [], privateField);
  }
});

test('PM respects project ownership and has no directory or community group search', () => {
  const find = search('pm');
  for (const q of ['Another PM', '112 Bay', 'Mel', 'nurse', 'Harbor', '5552229393', 'coordinator']) {
    assert.deepEqual(find(q), [], q);
  }
  assert.equal(find('Proposed')[0].kind, 'draft');
  assert.equal(find('Previous')[0].kind, 'archived');
  for (const q of ['local helper', 'Pat 301', 'Blossom', 'Piano Ari', '9 Bridge', '+1 555 189 2040', 'Jan 28 2027']) {
    assert.deepEqual(find(q).map(hit => hit.id), ['park'], q);
  }
});

test('Admin search respects community membership and keeps each role paired to the right community', () => {
  const find = search('admin');
  for (const q of ['West Park move-in', 'Park coordinator', 'East Beach director']) {
    const hits = find(q);
    assert.deepEqual(hits.map(hit => hit.id), ['mel']);
    assert.ok(hits[0].blocked);
  }
  assert.deepEqual(find('East move-in'), []);
  assert.deepEqual(find('West Director'), []);
  assert.equal(find('112 Bay Road')[0].kind, 'community');
  assert.equal(find('West Park')[0].kind, 'community');
  assert.deepEqual(find('confidential'), []);
  assert.deepEqual(find('sensitive'), []);
});

test('Shared names stay distinct while repeated links and duplicate IDs yield one result per destination', () => {
  const find = search('admin', { projects: [...projects, project], crmContacts: [...crmContacts, mel] });
  const hits = find('Mel ONeil');
  assert.deepEqual(hits.map(hit => hit.kind), ['contact', 'contact', 'active']);
  assert.notEqual(hits[0].detail, hits[1].detail);
  assert.deepEqual(find('5552229393').map(hit => hit.kind), ['contact', 'active']);
  assert.deepEqual(find('+1 555 222 0000').map(hit => hit.id), ['twin']);
  assert.deepEqual(find('Park').filter(hit => hit.id === 'park').map(hit => hit.kind).sort(), ['active', 'community']);
  assert.deepEqual(find('  '), []);
  assert.deepEqual(find('---'), []);
});
