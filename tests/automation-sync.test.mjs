import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Use the real row mappings, storage observers, outbox and sync engine. Only
// the database and unrelated file transfers are replaced.
const mocks = {
  '../supabase': 'export const supabase = db',
  '../fileStore': 'export const sweepFiles = async () => ({ outstanding: 0 }), countOutstanding = () => 0',
};
const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/sync/engine';
    export * from './src/lib/sync/outbox';
    export * from './src/lib/storage';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'cjs', write: false,
  plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: mocks[path] }));
  } }],
});

function database() {
  const tables = { automation_actions: [], crm_relationships: [], crm_contacts: [], app_settings: [] };
  const writes = [];
  return {
    tables, writes,
    channel: () => ({ on() {}, subscribe() {} }),
    from(table) {
      const db = this;
      const pk = table === 'app_settings' ? 'key' : 'id';
      const rows = tables[table] ?? [];
      const filters = {};
      let op, value, order, after, max = 1000;
      function query() {
        let matches = rows.filter(row => Object.entries(filters).every(([key, v]) => row[key] === v));
        if (!op) {
          if (after && db.failPage === table) return { error: new Error('page unavailable') };
          if (after) matches = matches.filter(row => row[pk] > after);
          if (order === pk) matches.sort((a, b) => a[pk].localeCompare(b[pk]));
          return { data: matches.slice(0, max) };
        }
        if (op === 'insert' && rows.some(r => r[pk] === value[pk])) return { error: { code: '23505' } };
        if (op === 'update' && !matches.length) return { data: [] };
        writes.push({ op, table, filters });
        const row = { ...structuredClone(value), updated_at: 'v' + writes.length };
        if (op === 'insert') rows.push(row);
        else Object.assign(matches[0], row);
        return db.dropReplies ? { error: new Error('network response lost') } : { data: [row] };
      }
      return {
        select() { return this; },
        eq(key, v) { filters[key] = v; return this; },
        order(key) { order = key; return this; },
        gt(key, v) { assert.equal(key, pk); after = v; return this; },
        limit(n) { max = Math.min(1000, n); return this; },
        insert(row) { op = 'insert'; value = row; return this; },
        update(row) { op = 'update'; value = row; return this; },
        maybeSingle() { return { data: query().data[0] ?? null }; },
        then(resolve, reject) { return Promise.resolve().then(query).then(resolve, reject); },
      };
    },
  };
}

async function device(db) {
  const store = new Map([['st-planner-sync-adopted', 'yes'], ['st-planner-communities-in-crm', '1']]);
  const module = {};
  const window = { addEventListener() {}, removeEventListener() {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, db, window, document: window, navigator: { onLine: true }, crypto, queueMicrotask,
    setTimeout() {}, clearTimeout() {}, setInterval() {},
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  const api = module.exports;
  await api.start();
  assert.equal(api.getSyncState().phase, 'idle', api.getSyncState().errorDetail);
  return api;
}

const id = 'p/example/plan/2027-01-11';
function edit(api, day) {
  const date = '2027-01-' + day;
  api.saveAutomationRecords([{ id, status: 'snoozed', until: date, projectId: 'example',
    label: 'Publish schedule', due: '2027-01-01', updatedAt: date }]);
  api.saveCrmRelationships([{ id: 'contact', status: 'Active', followUpDate: date, followUpNote: 'Call',
    activities: [{ id: 'entry', kind: 'Note', date, note: 'Plan' }], updatedAt: date }]);
  api.saveAutomationSettings({ ...api.loadAutomationSettings(), custom: [
    { id: 'rule', title: 'Reserve elevator', anchor: 'move-day', enabled: true, workdays: true, offset: -day },
  ] });
}
function verify(api, day) {
  assert.equal(api.loadAutomationRecords()[0].until, '2027-01-' + day);
  assert.equal(api.loadCrmRelationships()[0].followUpDate, '2027-01-' + day);
  assert.equal(api.loadAutomationSettings().custom[0].offset, -day);
}

test('two devices pull snoozes, follow-ups and custom rules and edit only the changed rows', async () => {
  const db = database();
  const desktop = await device(db);
  const phone = await device(db);
  edit(desktop, 12);
  await desktop.sync();
  assert.deepEqual(db.writes.map(w => w.table).sort(), ['app_settings', 'automation_actions', 'crm_relationships']);
  assert.ok(db.writes.every(w => w.op === 'insert'));
  await phone.sync();
  verify(phone, 12);
  const rulesVersion = db.tables.app_settings[0].updated_at;
  assert.equal(phone.getBaseline('appSettings', 'automation_rules'), rulesVersion);
  edit(phone, 13);
  await phone.sync();
  assert.equal(db.writes.length, 6);
  assert.ok(db.writes.slice(3).every(w => w.op === 'update' && w.filters.updated_at));
  assert.deepEqual(db.writes.findLast(w => w.table === 'app_settings').filters, { key: 'automation_rules', updated_at: rulesVersion });
  await desktop.sync();
  verify(desktop, 13);
  assert.equal(desktop.readOutbox().length + phone.readOutbox().length, 0);
});

test('lost replies to committed inserts and updates retry without duplicate rows or false conflicts', async () => {
  const db = database();
  const api = await device(db);
  for (const day of [12, 13]) {
    edit(api, day);
    db.dropReplies = true;
    await api.sync();
    assert.equal(api.readOutbox().length, 3);
    const count = db.writes.length;
    // JSONB may return an equivalent document with a different key order.
    const settings = db.tables.app_settings[0];
    settings.value = Object.fromEntries(Object.entries(settings.value).reverse());
    db.dropReplies = false;
    await api.sync();
    assert.equal(api.getSyncState().phase, 'idle');
    assert.equal(api.readOutbox().length, 0);
    assert.equal(db.writes.length, count);
    verify(api, day);
  }
  assert.equal(db.writes.length, 6);
});

for (const scenario of ['first insert', 'existing row']) {
  test('diverging edits on ' + scenario + ' preserve local and remote data for review', async () => {
    const db = database();
    const desktop = await device(db);
    if (scenario === 'existing row') {
      edit(desktop, 10);
      await desktop.sync();
    }
    const phone = await device(db);
    edit(desktop, 12);
    edit(phone, 13);
    await desktop.sync();
    await phone.sync();
    assert.equal(phone.getSyncState().phase, 'conflict');
    const clashes = phone.getSyncState().conflicts;
    assert.equal(clashes.length, 3);
    assert.ok(clashes.every(c => c.mine && c.theirs && c.serverVersion));
    assert.equal(phone.readOutbox().length, 3);
    verify(phone, 13);
    verify(await device(db), 12);
    if (scenario === 'existing row') {
      edit(desktop, 14);
      await desktop.sync();
      // A conflict dialog based on day 12 must not overwrite newer edits.
      for (const clash of clashes) await phone.resolveKeepMine(clash);
      verify(await device(db), 14);
      verify(phone, 13);
      const refreshed = phone.getSyncState().conflicts;
      assert.equal(refreshed.length, 3);
      for (const clash of refreshed) await phone.resolveKeepMine(clash);
      await desktop.sync();
      verify(desktop, 13);
    } else {
      for (const clash of clashes) await phone.resolveTakeTheirs(clash);
      verify(phone, 12);
    }
    assert.equal(phone.readOutbox().length, 0);
  });
}

test('a failed page preserves the prior snapshot and retry fetches all rows past the API cap', async () => {
  const db = database();
  const api = await device(db);
  const collections = [
    ['crm_contacts', api.loadCrmContacts], ['crm_relationships', api.loadCrmRelationships],
    ['automation_actions', api.loadAutomationRecords],
  ];
  for (const [table] of collections) {
    db.tables[table] = Array.from({ length: 1002 }, (_, i) => ({ id: String(2002 - i), updated_at: 'v1' }));
  }
  db.failPage = 'automation_actions';
  await api.sync();
  assert.equal(api.getSyncState().phase, 'error');
  for (const [, load] of collections) assert.equal(load().length, 0);
  db.failPage = null;
  await api.sync();
  assert.equal(api.getSyncState().phase, 'idle');
  for (const [table, load] of collections) {
    assert.equal(load().length, 1002);
    assert.deepEqual(new Set(load().map(r => r.id)), new Set(db.tables[table].map(r => r.id)));
  }
});

test('a community coordinator syncs by community, with independent edits and stale update protection', async () => {
  const db = database();
  const desktop = await device(db);
  const phone = await device(db);
  const group = (id, coordinatorId) => ({ id, coordinatorId, members:[{contactId:coordinatorId,role:'Move coordinator'}], excludedIds:[] });
  desktop.saveCommunityGroups([group('west','c1')]);
  await desktop.sync();
  phone.saveCommunityGroups([group('east','c2')]);
  await phone.sync();
  assert.equal(phone.loadCommunityGroups().length,2);
  await desktop.sync();
  assert.equal(desktop.loadCommunityGroups().find(g=>g.id==='east').coordinatorId,'c2');
  assert.equal(db.tables.app_settings.length,2);
  desktop.saveCommunityGroups([group('west','c3'),group('east','c2')]);
  phone.saveCommunityGroups([group('west','c4'),group('east','c2')]);
  await desktop.sync();
  await phone.sync();
  assert.equal(phone.getSyncState().phase,'conflict');
  assert.equal(phone.getSyncState().conflicts[0].id,'community_group/west');
  assert.equal(phone.loadCommunityGroups().find(g=>g.id==='west').coordinatorId,'c4');
  assert.equal(db.tables.app_settings.find(r=>r.key==='community_group/west').value.coordinatorId,'c3');
});

test('a stale device cannot silently recreate a contact removed by an admin merge', async () => {
  const db = database();
  db.tables.crm_contacts.push({id:'retired', name:'Example', updated_at:'v0', created_at:'2026-01-01'});
  const deviceA = await device(db);
  const [retired] = deviceA.loadCrmContacts();
  deviceA.saveCrmContacts([{ ...retired, name:'Changed offline' }]);
  db.tables.crm_contacts.splice(0,1);
  await deviceA.sync();
  const state = deviceA.getSyncState();
  assert.equal(state.phase, 'conflict', state.errorDetail);
  assert.equal(state.conflicts[0].theirs, null);
  assert.equal(state.conflicts[0].mine.name, 'Changed offline');
  assert.equal(db.tables.crm_contacts.length, 0);
  assert.equal(deviceA.readOutbox().length, 1);
});
