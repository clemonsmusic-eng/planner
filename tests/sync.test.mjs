import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';

const mocks = {
  '../supabase': 'export const supabase = db',
  '../storage': 'export const observeSaves = fn => env.save = fn, loadProjects = () => env.local, loadCrmContacts = () => []',
  '../fileStore': 'export const sweepFiles = async () => ({ outstanding: 0 }), countOutstanding = () => 0',
  './entities': `
    const project = { key:'projects', label:'Projects', table:'projects', version:true,
      load:()=>env.local, id:r=>r.id, toRow:r=>r, fromRow:r=>r, applyLocal:rows=>env.local=rows };
    const team = { ...project, key:'teamMembers', table:'team_members', label:'Team',
      load:()=>env.roster, fromRow:({updated_at,...row})=>row, applyLocal:rows=>env.roster=rows };
    export const ENTITIES = [project,team], entityByKey = new Map(ENTITIES.map(entity=>[entity.key,entity]))`,
};
const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/sync/engine';
    export * from './src/lib/sync/outbox';
    export * from './src/lib/supplies';
    export * from './src/lib/projectBackup';
    export * from './src/lib/sync/errors';
    export * from './src/lib/teamComparison';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'cjs', write: false,
  plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({filter: /.*/}, ({path}) => Object.hasOwn(mocks,path) ? {path, namespace:'mock'} : undefined);
    b.onLoad({filter: /.*/, namespace:'mock'}, ({path}) => ({contents:mocks[path]}));
  }}],
});

function rosterQuery(env) {
  return {
    eq(key,value) { if (key==='updated_at') this.version=value; return this; },
    update(row) { this.row=row; return this; },
    async order() {
      const data=[{...env.serverMember}];
      env.reads++;
      await env.blockRead?.();
      return {data};
    },
    async maybeSingle() {return {data:env.serverMember};},
    select() {
      if (!this.row) return this;
      if (env.offline) return {error:new Error('Failed to fetch')};
      if (this.version!==env.serverMember.updated_at) return {data:[]};
      env.serverMember={...this.row,updated_at:'new'+(++env.writes)};
      env.onWrite?.();
      return {data:[env.serverMember]};
    },
  };
}

async function fixture(Clock = Date, joined = true) {
  const storage = new Map([['st-planner-sync-adopted','yes']]);
  if (!joined) storage.clear();
  const env = { local: [], remote: new Map(), alerts: 0, roster:[], reads:0, writes:0,
    serverMember:{id:'m',name:'Original',updated_at:'v1'} };
  const channel = { on(){}, subscribe(){}, unsubscribe(){} };
  const db = { channel:()=>channel, from:table=>table==='team_members'?rosterQuery(env):({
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
  env.team=name=>{env.roster=[{id:'m',name}];env.save('teamMembers',env.roster);};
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

const settle = () => new Promise(resolve=>setImmediate(resolve));

test('Team saves immediately without debounce, including edits made while uploading', async()=>{
  const {api,env}=await fixture();
  env.onWrite=()=>{env.onWrite=null;env.team('Second');};
  env.team('First');
  assert.equal(api.getSyncState().teamStatus,'waiting');
  await settle();
  assert.equal(env.serverMember.name,'Second');
  assert.equal(env.writes,2);
  assert.equal(api.readOutbox().length,0);
  assert.equal(api.getSyncState().teamStatus,'confirmed');
});

test('a project conflict holds the project but permits a roster refresh', async()=>{
  const {api,env}=await fixture();
  api.setBaseline('projects','a','old');
  env.edit({id:'a',name:'Keep this local copy'});
  env.serverMember.name='Newer';
  await api.sync();
  assert.equal(api.getSyncState().phase,'conflict');
  assert.equal(env.roster[0].name,'Newer');
  env.serverMember.name='Latest';
  await api.refreshTeam();
  assert.equal(env.roster[0].name,'Latest');
  assert.equal(env.local[0].name,'Keep this local copy');
  assert.equal(api.readOutbox()[0].id,'a');
});

test('a concurrent Team change cannot be overwritten with an unreviewed version', async()=>{
  const {api,env}=await fixture();
  env.serverMember={id:'m',name:'Elsewhere',updated_at:'v2'};
  env.team('Here');
  await settle();
  const clash=api.getSyncState().conflicts[0];
  assert.equal(api.getSyncState().teamStatus,'conflict');
  assert.equal(clash.theirs.name,'Elsewhere');
  env.serverMember={id:'m',name:'Third edit',updated_at:'v3'};
  await api.resolveKeepMine(clash);
  assert.equal(env.serverMember.name,'Third edit');
  assert.equal(env.roster[0].name,'Here');
  await api.resolveTakeTheirs(api.getSyncState().conflicts[0]);
  assert.equal(env.roster[0].name,'Third edit');
  assert.equal(api.readOutbox().length,0);
});

test('a stale roster read cannot replace a later offline edit, and retry sends it', async()=>{
  const {api,env}=await fixture();
  let release;
  env.blockRead=()=>new Promise(resolve=>{release=resolve;});
  const pull=api.refreshTeam();
  env.offline=true;
  env.team('Waiting');
  release();
  await pull;
  await settle();
  assert.equal(api.getSyncState().teamStatus,'failed');
  assert.equal(env.roster[0].name,'Waiting');
  assert.equal(api.readOutbox().length,1);
  env.blockRead=null;
  env.offline=false;
  await api.refreshTeam();
  assert.equal(env.serverMember.name,'Waiting');
  assert.equal(api.readOutbox().length,0);
});

test('an unjoined device cannot silently upload, and selected recovery fields are isolated', async()=>{
  const {api,env}=await fixture(Date,false);
  env.team('Local only');
  await api.refreshTeam();
  assert.equal(api.getSyncState().phase,'unlinked');
  assert.equal(env.reads+env.writes,0);
  const shared={id:'a',name:'Original',availability:{Mon:'AM',Tue:'PM'},phaseRoles:{}};
  const local={...shared,name:'Other',availability:{Mon:'PM',Tue:'Unavailable'}};
  const differences=api.teamDifferences(local,shared);
  const merged={...shared};
  differences.find(change=>change.key==='day-Mon').apply(merged);
  assert.equal(merged.availability.Mon,'PM');
  assert.equal(merged.availability.Tue,'PM');
  assert.equal(merged.name,'Original');
  assert.equal(shared.availability.Mon,'AM');
});

test('a temporary availability conflict preserves both copies and isolates the override list from regular hours', async()=>{
  const {api,env}=await fixture();
  const period = {id:'once', startDate:'2027-01-04', endDate:'2027-01-04', slot:'AM'};
  const shared = {id:'m', name:'Pat', phaseRoles:{}, availability:{Mon:'Full Day',overrides:[period]}};
  const changed = {...period,slot:'Custom',startTime:'10:00',endTime:'14:00'};
  const local = {...shared, availability:{Mon:'PM',overrides:[changed]}};
  env.serverMember={...shared,updated_at:'v2'};
  env.roster=[local];
  env.save('teamMembers',env.roster);
  await settle();
  const conflict=api.getSyncState().conflicts[0];
  assert.equal(api.getSyncState().phase,'conflict');
  const differences=api.teamDifferences(conflict.mine,conflict.theirs);
  const temporary=differences.find(change=>change.key==='availabilityOverrides');
  assert.match(temporary.shared,/2027-01-04.*AM/);
  assert.match(temporary.local,/10am.*2pm/);
  const merged={...shared};
  temporary.apply(merged);
  assert.equal(merged.availability.Mon,'Full Day');
  assert.equal(merged.availability.overrides[0].slot,'Custom');
  assert.equal(shared.availability.overrides[0].slot,'AM');
  const weekly={...shared};
  differences.find(change=>change.key==='day-Mon').apply(weekly);
  assert.equal(weekly.availability.Mon,'PM');
  assert.equal(weekly.availability.overrides[0].slot,'AM');
  await api.resolveTakeTheirs(conflict);
  assert.equal(env.roster[0].availability.overrides[0].slot,'AM');
  assert.equal(api.readOutbox().length,0);
});
