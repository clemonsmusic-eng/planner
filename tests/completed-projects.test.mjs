import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/completedProjects';
      export { canOpenPage } from './src/lib/pageAccess';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { completedMoves, matchesMove, moveDateLabel, sortMoves, canOpenPage } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=completed.mjs').toString('base64'));

function client(id, fields = {}) {
  return {
    id, crm_id: null, project_id: null, first_name: 'Kit', last_name: 'Lee', nickname: '',
    community: '', room: '', move_date: null, month_day: '', move_type: '', contacts: [],
    pets: '', notes: '', ...fields,
  };
}
function project(id, fields = {}) {
  return { id, inputs: {
    clientName: 'Kit Lee', status: 'archived', community: 'River Park', targetMoveDate: '2026-01-04',
    moveType: 'Local', specialNotes: 'Use west entrance', ...fields,
  } };
}
const crm = [
  { id: 'a', company: 'River Park East', name: '', contactType: 'Community' },
  { id: 'b', company: 'River Park', name: '', contactType: 'Community' },
  { id: 'c', company: 'River Park', name: 'Ali', contactType: 'Sales Coordinator' },
];
const ids = (rows) => rows.map((row) => row.id);

test('only explicit archive links combine records, even when the household name is repeated', () => {
  const history = [
    client('past', { first_name: 'Kit and Alex', project_id: 'same', room: '10?' }),
    client('earlier', { move_date: '2025-01-07', community: 'Other residence' }),
  ];
  const projects = [project('same'), project('different'), project('active', { status: 'active' }), project('draft', { status: 'draft' })];
  const moves = completedMoves(history, projects, crm);
  assert.deepEqual(ids(moves), ['client-past', 'client-earlier', 'project-different']);
  assert.equal(moves[0].name, 'Kit and Alex Lee');
  assert.equal(moves[0].date, '2026-01-04');
  assert.equal(moves[0].room, '10?');
  assert.equal(moves[0].notes, 'Use west entrance');
  assert.equal(moves[0].projectId, 'same');
  assert.equal(moves[2].crmId, 'b');
  assert.equal(history[0].move_date, null);
  projects[0].inputs.status = 'active';
  const [reopened] = completedMoves(history, projects, crm);
  assert.equal(reopened.projectId, undefined);
  assert.equal(reopened.notes, '');
  assert.equal(reopened.date, '');
});

test('community links prefer a stable CRM id and use exact matches for planner projects', () => {
  const moves = completedMoves([
    client('alias', { crm_id: 'b', community: 'RP' }),
    client('missing', { crm_id: 'removed', community: 'River' }),
    client('same', { community: 'river park' }),
  ], [], crm);
  assert.equal(moves[0].community, 'River Park');
  assert.equal(moves[0].location, 'RP');
  assert.equal(moves[0].crmId, 'b');
  assert(matchesMove(moves[0], 'RP'));
  assert.equal(moves[1].crmId, undefined);
  assert.equal(moves[2].crmId, 'b');
});

test('dates stay local to the move, with yearless dates and blanks last both ways', () => {
  const rows = completedMoves([
    client('unknown'), client('nov', { month_day: '11/1' }), client('apr', { month_day: '4/17' }),
    client('new', { move_date: '2026-01-01' }), client('old', { move_date: '2025-12-31' }),
  ], [], []);
  assert.deepEqual(sortMoves(rows, 'date', false).map(moveDateLabel), ['Dec 31, 2025', 'Jan 1, 2026', '4/17', '11/1', '—']);
  assert.deepEqual(sortMoves(rows, 'date', true).map(moveDateLabel), ['Jan 1, 2026', 'Dec 31, 2025', '11/1', '4/17', '—']);
  assert.equal(rows[0].id, 'client-unknown');
});

test('last name, one-name clients and communities sort independently', () => {
  const moves = completedMoves([
    client('a', { first_name: 'Val', last_name: '', community: 'Brook' }),
    client('b', { first_name: '', last_name: 'Abel' }),
    client('c', { first_name: 'Alex and Sam', last_name: 'Wu', community: 'Aspen' }),
  ], [], []);
  assert.deepEqual(sortMoves(moves, 'name', false).map((x) => x.name), ['Abel', 'Val', 'Alex and Sam Wu']);
  assert.deepEqual(ids(sortMoves(moves, 'name', true)), ['client-c', 'client-a', 'client-b']);
  assert.deepEqual(ids(sortMoves(moves, 'community', false)), ['client-c', 'client-a', 'client-b']);
  assert.deepEqual(ids(sortMoves(moves, 'community', true)), ['client-a', 'client-c', 'client-b']);
});

test('search includes nickname, room, family members, roles, pets and notes', () => {
  const [move] = completedMoves([client('a', {
    nickname: 'Kiki', room: '402?', move_type: 'Inbound', notes: 'Call first', pets: 'Pip - Cat',
    contacts: [{ name: 'Marley', relationship: 'Niece', poa: true }, { name: 'Sam', relationship: 'Caregiver', poa: false }],
  })], [], []);
  for (const term of ['kIkI 402?', 'Niece POA', 'MARLEY', 'Sam caregiver', 'cat pip', 'call first', 'inbound']) {
    assert(matchesMove(move, term), term);
  }
  assert(!matchesMove(move, 'unknown person'));
});

test('a point of contact is not automatically assigned power of attorney', () => {
  const [move] = completedMoves([], [project('p', { contacts: [
    { crmId: 'd' }, { crmId: 'a' }, { crmId: 'c' }, { crmId: 'gone' },
    { crmId: null, details: { name: 'Chris', contactType: 'Daughter' } },
  ] })], [...crm, { id: 'd', name: 'Sid', contactType: 'Client POA/POC' }]);
  assert.deepEqual(move.contacts.map((p) => [p.name, p.poa]), [['Sid', false], ['Chris', false]]);
});

test('completed directory uses the same role restrictions as CRM', () => {
  for (const level of ['admin', 'pm', 'team']) {
    assert.equal(canOpenPage(level, 'completed'), canOpenPage(level, 'crm'));
    assert.equal(canOpenPage(level, 'completed'), level === 'admin');
  }
});

test('history-only projects accept corrections, including clearing the room and changing community', () => {
  const history = [client('original', { project_id: 'new', room: '3?', month_day: '9/6', crm_id: 'a', community: 'River Park East' })];
  const projects = [project('new', {
    fromCompletedHistory: true, roomNumber: '3B', clientName: 'Kit Green', contacts: [{ crmId: 'b' }],
  })];
  const [move] = completedMoves(history, projects, crm);
  assert.equal(move.name, 'Kit Green');
  assert.equal(move.lastName, 'Green');
  assert.equal(move.crmId, 'b');
  assert.equal(move.room, '3B');
  assert.equal(move.date, '2026-01-04');
  assert.equal(move.monthDay, '');
  projects[0].inputs.roomNumber = '';
  projects[0].inputs.targetMoveDate = '';
  const [cleared] = completedMoves(history, projects, crm);
  assert.equal(cleared.room, '');
  assert.equal(moveDateLabel(cleared), '9/6');
  assert.equal(history[0].room, '3?');
});

test('room edits preserve completed calendar dates and separate plan targets', () => {
  const history = [client('old', { project_id: 'planned', move_date: '2026-01-17' })];
  const projects = [project('planned', { roomNumber: '004-B' })];
  const [move] = completedMoves(history, projects, crm);
  assert.equal(move.date, '2026-01-17');
  assert.equal(projects[0].inputs.targetMoveDate, '2026-01-04');
  assert(matchesMove(move, '004-B'));
});

test('only admins can open Team', () => {
  for (const level of ['admin', 'pm', 'team']) {
    assert.equal(canOpenPage(level, 'team'), level === 'admin');
  }
});

test('a completed project keeps the selected community even when two offices share a name', () => {
  const book = [...crm, {...crm[1],id:'other'}];
  const rows = completedMoves([], [project('reference',{communityId:'other'}), project('ambiguous')], book);
  assert.equal(rows[0].crmId,'other');
  assert.equal(rows[1].crmId,undefined);
});
