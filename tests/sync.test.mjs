import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';

const mocks = {
  '../supabase': 'export const supabase = db',
  '../storage': 'export const observeSaves = fn => env.save = fn, loadProjects = () => env.local',
  '../fileStore': 'export const sweepFiles = async () => ({ outstanding: 0 }), countOutstanding = () => 0',
  './entities': `
    const project = { key:'projects', label:'Projects', table:'projects', version:r=>r.updated_at,
      load:()=>env.local, id:r=>r.id, toRow:r=>r, fromRow:r=>r, applyLocal:rows=>env.local=rows };
    export const ENTITIES = [project], entityByKey = new Map([['projects',project]])`,
};
const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/sync/engine';
    export * from './src/lib/sync/outbox';
    export * from './src/lib/supplies';
    export * from './src/lib/projectBackup';
    export * from './src/lib/sync/errors';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'cjs', write: false,
  plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({filter: /.*/}, ({path}) => Object.hasOwn(mocks,path) ? {path, namespace:'mock'} : undefined);
    b.onLoad({filter: /.*/, namespace:'mock'}, ({path}) => ({contents:mocks[path]}));
  }}],
});

async function fixture(Clock = Date) {
  const storage = new Map([['st-planner-sync-adopted','yes']]);
  const env = { local: [], remote: new Map(), alerts: 0 };
  const channel = { on(){}, subscribe(){}, unsubscribe(){} };
  const db = { channel:()=>channel, from:()=>({
    select:()=>({
      trigger:env.duringDownload?.(), data:[...env.remote.values()], error:env.readError, count:null,
      eq:()=>({maybeSingle:()=>({data:null})}),
    }),
    update:()=>({eq(){return this},select:()=>({data:[]})}),
    upsert:row=>({select:async()=>{
      if (row.id === env.fail) return {error: new Error('write refused')};
      env.remote.set(row.id,row);
      env.duringUpload?.();
      return {data:[row]};
    }}),
  }) };
  const window = { addEventListener(){}, removeEventListener(){}, alert(){env.alerts++} };
  const module = {};
  runInNewContext(bundle.outputFiles[0].text, {
    module, Date:Clock, window, document:window, env, db, crypto, queueMicrotask,
    navigator:{onLine:true}, setTimeout(){}, setInterval(){}, clearTimeout(){},
    localStorage:{ getItem:k=>storage.get(k), setItem:(k,v)=>{
      if (env.full) throw new Error('storage quota');
      storage.set(k,v);
    }},
  });
  const api = module.exports;
  await api.start();
  env.edit = (...items)=>{ env.local = items; env.save('projects',items); };
  return {api, env};
}

test('editing a project during upload keeps the newer revision', async()=>{
  const {api,env} = await fixture();
  env.edit({id:'a',name:'first'});
  env.duringUpload = ()=>env.edit({id:'a',name:'second'});
  await api.sync();
  assert.equal(env.local[0].name,'second');
  assert.equal(api.readOutbox().length,1);
  env.duringUpload = null;
  await api.sync();
  assert.equal(env.remote.get('a').name,'second');
  assert.equal(api.readOutbox().length,0);
});

test('bad record does not block later uploads or get lost',async()=>{
  const {api,env} = await fixture();
  env.fail='a';
  env.edit({id:'a'},{id:'b'});
  await api.sync();
  assert.ok(env.remote.has('b'));
  assert.equal(api.readOutbox()[0].id,'a');
  assert.equal(api.getSyncState().phase,'error');
  assert.equal(env.local.length,2);
});

test('keep mine recreates a remotely deleted project',async()=>{
  const {api,env} = await fixture();
  api.setBaseline('projects','a','old');
  env.edit({id:'a'});
  await api.sync();
  assert.equal(api.getSyncState().phase,'conflict');
  await api.resolveKeepMine(api.getSyncState().conflicts[0]);
  assert.ok(env.remote.has('a'));
});

test('failed count cannot report an empty server',async()=>{
  const {api,env} = await fixture();
  env.readError = new Error('offline');
  await assert.rejects(api.serverIsEmpty(),/offline/);
});

test('quota failure retains the queue and warns the user',async()=>{
  const {api,env} = await fixture();
  env.full=true;
  env.edit({id:'a'});
  await Promise.resolve();
  assert.equal(env.alerts,1);
  assert.equal(api.readOutbox().length,1);
  env.full=false;
  await api.sync();
  assert.ok(env.remote.has('a'));
});

test('return draws from prior dates without affecting other stock',async()=>{
  const {api} = await fixture();
  const rows = [{supplyId:'a',date:'2020-01-01',quantity:2},{supplyId:'b',date:'2020-01-01',quantity:3}];
  const next = api.adjustUsage(rows,'a',-1);
  assert.equal(next[0].quantity,1);
  assert.equal(next[1].quantity,3);
  assert.match(api.errorSummary(new Error('PGRST204 crm_contacts address column')),/0004/);
});

test('edit arriving during download prevents stale replacement',async()=>{
  const {api,env} = await fixture();
  env.duringDownload = ()=>env.edit({id:'local'});
  await api.sync();
  assert.equal(env.local[0].id,'local');
  assert.equal(api.readOutbox().length,1);
  env.duringDownload = null;
  await api.sync();
  assert.ok(env.remote.has('local'));
});

test('backup recovery assigns a new id without changing the original',async()=>{
  const {api} = await fixture();
  const original = {id:'a',inputs:{clientName:'Test',projectName:'Move',status:'active',contractedServices:[]},schedule:null};
  const [loaded] = api.parseBackup(JSON.stringify({format:'st-projects-v1',projects:[original]}));
  const copy = api.recoveredCopy(loaded);
  assert.notEqual(copy.id,loaded.id);
  assert.equal(loaded.inputs.status,'active');
  assert.equal(copy.inputs.status,'archived');
  assert.throws(()=>api.parseBackup('{"format":"st-projects-v1","projects":[{}]}'));
});

test('evening draws use the local calendar date',async()=>{
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const {api} = await fixture(class extends Date {
      constructor(...args) { super(...(args.length ? args : ['2025-02-02T02:00:00Z'])); }
    });
    assert.equal(api.newUsageEntry('a',1).date,'2025-02-01');
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});
