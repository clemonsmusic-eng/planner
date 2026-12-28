import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';

const bundle = await build({
  entryPoints: ['src/lib/teamDraft.ts'], write: false, bundle: true, format: 'cjs',
});

function fixture() {
  const rows = new Map();
  const module = {};
  const localStorage = {
    getItem: key => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, value),
    removeItem: key => rows.delete(key),
  };
  runInNewContext(bundle.outputFiles[0].text, { module, localStorage });
  return { ...module.exports, localStorage, rows };
}

const member = {
  id: 'one', name: 'Pat', phaseRoles: { 'phase-1': ['PM'] }, availability: { Mon: 'PM', Tue: 'AM' },
};
const base = [member];
const edited = [{ ...member, name: 'Pat Smith', timeOff: [{ id: 'two', startDate: '2027-01-01', endDate: '2027-01-02' }] }];

test('recovery restores the draft and its baseline only for its owner, outside the saved roster', () => {
  const { rows, openTeamDraft, sameRoster } = fixture();
  rows.set('st-planner-team', JSON.stringify(base));
  assert.equal(openTeamDraft('first').write({ base, edited }), true);
  assert.equal(openTeamDraft('second').draft, null);
  assert.equal(openTeamDraft('local').draft, null);
  const recovery = openTeamDraft('first');
  assert(sameRoster(recovery.draft.base, base));
  assert(sameRoster(recovery.draft.edited, edited));
  assert.equal(rows.get('st-planner-team'), JSON.stringify(base));
  assert.equal(recovery.write(null), true);
  assert.equal(openTeamDraft('first').draft, null);
  assert.equal(rows.size, 1);
});

test('an empty roster can be recovered and stale windows cannot discard a different draft', () => {
  const { openTeamDraft } = fixture();
  const stale = openTeamDraft('local');
  openTeamDraft('local').write({ base, edited: [] });
  assert.equal(stale.write(null), false);
  assert.equal(stale.write({ base, edited }), false);
  assert.equal(openTeamDraft('local').draft.edited.length, 0);
});

test('the save guard detects newer edits and reordered members but ignores JSON key order and storage defaults', () => {
  const { sameRoster } = fixture();
  assert(sameRoster(base, [{ ...member, availability: { Tue: 'AM', Mon: 'PM' },
    experience: { cleanout: 'Average', packAndSort: 'Average' }, timeOff: [] }]));
  assert(!sameRoster(base, edited));
  assert(!sameRoster(base, [{ ...member, availability: { Mon: 'PM', Tue: 'PM' } }]));
  assert(!sameRoster([...base, ...edited], [...edited, ...base]));
});

test('blocked storage and invalid recovery data do not prevent using the Team page', () => {
  const { openTeamDraft, rows, localStorage } = fixture();
  openTeamDraft('local').write({ base, edited });
  rows.set([...rows.keys()][0], '{"edited":[null],"base":[]}');
  assert.equal(openTeamDraft('local').draft, null);
  localStorage.setItem = () => { throw new Error('Quota'); };
  assert.equal(openTeamDraft('local').write({ base, edited }), false);
});
