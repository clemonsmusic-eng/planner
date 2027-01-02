import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/crmMerge';
      export * from './src/lib/communities';
      export * from './src/lib/crmRelationships';
      export { linkedCounts } from './src/lib/crmDirectory';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { prepareMerge, createRelationship, communityMembers, contactHistory, moveTimeline,
  linkedCounts, communityGroupFromRow } = await import('data:text/javascript;base64,' +
    Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=crm-merge.mjs').toString('base64'));

const now = '2027-01-06T19:00:00Z';
const today = '2027-01-06';
const office = { id: 'west', company: 'West Park', contactType: 'Community', updatedAt: 'a' };
const annex = { id: 'east', company: 'East Park', contactType: 'Community', updatedAt: 'b' };
const a = { id: 'a', company: 'West Park', name: 'Mel Lee', contactType: 'Director', email: 'director@example.org',
  notes: 'Reception desk', updatedAt: 'older' };
const b = { id: 'b', company: 'East Park', name: 'Melanie Lee', contactType: 'Sales', email: 'sales@example.org',
  notes: 'Mobile after 3pm', cellPhone: '555-0105', updatedAt: 'newer' };
const aHistory = { ...createRelationship(a.id), updatedAt: 'v1', status: 'Active', followUpDate: '2027-05-01',
  followUpNote: 'Review spring schedule', activities: [{ id:'z', date:today, note:'Private meeting notes', kind:'Meeting' }] };
const bHistory = { ...createRelationship(b.id), updatedAt: 'v2', followUpDate: '2027-02-22',
  followUpNote: 'Review unloading times', activities: [{ id:'z', date:today, note:'Called for availability', kind:'Call' }] };
const west = { id:'west', coordinatorId:'a', members:[{contactId:'a',role:'Manager'}],
  excludedIds:[], moveRules:{ hours:'9–3', elevator:'Book in advance' } };
const east = { id:'east', coordinatorId:'b', members:[{contactId:'b',role:'Sales director'}],
  excludedIds:['x'], moveRules:{ hours:'10–2', insurance:'COI' } };
const provider = { company:'Movers', contacts:[
  { id:'1', crmId:'b', role:'Driver', primary:true }, { id:'2', crmId:'a', role:'Sales' },
  { id:'3', crmId:null, role:'One-off', details:{name:'Pat'} },
] };
const project = { id:'p', updatedAt:'p1', inputs:{ community:'East Park', isLocked:true, status:'archived',
  contacts: [{ id:'a1', crmId:'a' },{ id:'b1', crmId:'b' }], contractors:[provider] }, documents:{}, checklist:{}, schedule:{days:[]} };
const original = { projects:[project], crmContacts:[office,annex,a,b], crmRelationships:[aHistory,bHistory], communityGroups:[west,east] };

test('merging people remaps all CRM links without mixing roles or rewriting a schedule', () => {
  const before = structuredClone(original);
  const { review, next } = prepareMerge(original,'a','b',today,now);
  assert.deepEqual(original,before);
  assert.equal(review.keepHistoryVersion, 'v1');
  assert.equal(review.dropVersion,'newer');
  assert.equal(review.projects[0].version, 'p1');
  assert.deepEqual(Object.keys(review.projects[0].patch).sort(), ['contacts','contractors']);
  assert.equal(next.projects[0].schedule,project.schedule);
  assert.equal(next.projects[0].documents,project.documents);
  assert.deepEqual(next.projects[0].inputs.contacts,[{id:'a1',crmId:'a'}]);
  assert.deepEqual(next.projects[0].inputs.contractors[0].contacts,
    [{...provider.contacts[0],crmId:'a'},...provider.contacts.slice(1)]);
  assert.deepEqual(next.crmContacts.map(c=>c.id),['west','east','a']);
  assert.equal(review.contact.email,a.email);
  assert.equal(review.contact.cellPhone,b.cellPhone);
  for (const text of [b.email,a.notes,b.notes,b.name,b.company]) assert.ok(review.contact.notes.includes(text));
  assert.doesNotMatch(review.contact.notes,/Private meeting/);
  assert.deepEqual(review.history.activities.map(x=>x.kind),['Meeting','Call','Note']);
  assert.equal(new Set(review.history.activities.map(x=>x.id)).size,3);
  assert.equal(review.history.followUpDate,bHistory.followUpDate);
  assert.match(review.history.followUpNote,/spring schedule/);
  assert.match(review.history.followUpNote,/unloading times/);
  assert.equal(next.communityGroups[1].coordinatorId,'a');
  assert.deepEqual(next.communityGroups[1].members,[{contactId:'a',role:'Sales director'}]);
  assert.equal(next.communityGroups[0],west);
});

test('either opt-out prevents outreach, clears coordination and retains private follow-up history', () => {
  for (const blocked of ['a','b']) {
    const {next,review} = prepareMerge({...original, crmRelationships:original.crmRelationships.map(r=>
      r.id===blocked ? {...r,status:'Do not contact'} : r)},'a','b',today,now);
    assert.equal(review.history.status,'Do not contact');
    assert.equal(review.history.followUpDate,'');
    assert.equal(review.history.followUpNote,'');
    assert.match(review.history.activities.at(-1).note,/spring schedule/);
    assert.match(review.history.activities.at(-1).note,/unloading times/);
    assert.ok(next.communityGroups.every(g=>!g.coordinatorId));
  }
});

test('community merge keeps prior roles, coordinator, rules, implicit members and name-only project links', () => {
  const implicit = {id:'x2',name:'Alex',company:'East Park',contactType:'Facilities manager'};
  const source = { ...original, crmContacts:[...original.crmContacts,implicit],
    projects:[project,{id:'active',inputs:{communityId:'east',community:'Former name',contacts:[{id:'office',crmId:'east'}]}}] };
  const {next,review} = prepareMerge(source,'west','east',today,now);
  assert.deepEqual(next.projects.map(p=>p.inputs.communityId),['west','west']);
  assert.equal(next.projects[1].inputs.contacts[0].crmId,'west');
  assert.equal(next.projects[0].inputs.community,'East Park');
  assert.deepEqual(review.groups.at(-1),{id:'east'});
  const group = next.communityGroups[0];
  assert.equal(next.communityGroups.length,1);
  assert.equal(group.coordinatorId,'a');
  assert.deepEqual(group.excludedIds,['x']);
  assert.deepEqual(group.moveRules,{hours:'9–3\n10–2',insurance:'COI',elevator:'Book in advance'});
  assert.deepEqual(communityMembers(next.crmContacts[0],next.crmContacts,group).map(m=>m.role),
    ['Main office','Manager','Sales director','Facilities manager']);
  assert.deepEqual(communityGroupFromRow('west', JSON.parse(JSON.stringify(group))),group);
  assert.deepEqual(communityGroupFromRow('west',{moveRules:{hours:'   ',insurance:5,loadingDock:' North '}}).moveRules,
    {loadingDock:'North'});
});

test('alternate roles and automatic company membership survive a merge into a different company', () => {
  const group = {...west,members:[...west.members,{contactId:'b',role:'Coordinator'}]};
  const {next} = prepareMerge({...original,communityGroups:[group]},'a','b',today,now);
  assert.deepEqual(next.communityGroups[0].members,[{contactId:'a',role:'Manager / Coordinator'}]);
  assert.deepEqual(next.communityGroups[1].members,[{contactId:'a',role:'Sales'}]);
  assert.equal(next.communityGroups[1].id,'east');
});

test('only distinct contacts of compatible kinds can be merged', () => {
  for (const id of ['west','a','unknown']) {
    assert.throws(()=>prepareMerge(original,'a',id,today,now),/Choose two/);
  }
});

test('timeline uses published move days once per date and isolates plans, past and ambiguous names', () => {
  const day = date => ({date,entries:[{phaseId:'phase-5-1'},{phaseId:'phase-5-2'}]});
  const active = {id:'active',inputs:{communityId:'west',community:'West Park'},schedule:{days:[
    day('2027-02-02'),day('2026-12-12'),day(today),day(today),day('invalid')]}};
  const draft = {...active,id:'draft',inputs:{...active.inputs,status:'draft'}};
  const target = {id:'target',inputs:{communityId:'west',targetMoveDate:'2027-05-22'}};
  const ambiguous = {id:'alias',inputs:{community:'West Park'}};
  const crm = [office,{...annex,company:'West Park'}];
  const projects = [ambiguous,active,draft,target];
  const history = contactHistory(office,projects,crm,[]);
  const {upcoming,previous,planned} = moveTimeline(history.active,today);
  assert.deepEqual(upcoming.map(m=>m.date),[today,'2027-02-02']);
  assert.deepEqual(previous.map(m=>m.date),['2026-12-12']);
  assert.deepEqual(planned.map(m=>m.project.id),['draft','target']);
  assert.equal(linkedCounts(projects,crm).get('west'),3);
  assert.equal(linkedCounts(projects,crm).has('east'),false);
});

test('an excluded duplicate cannot cancel the coordinator’s valid automatic membership', () => {
  const source = { ...original, communityGroups: [{...west,members:[],excludedIds:['b']}] };
  const {next} = prepareMerge(source,'a','b',today,now);
  const group = next.communityGroups[0];
  assert.deepEqual(group.excludedIds,[]);
  assert.equal(communityMembers(office,next.crmContacts,group).find(m=>m.coordinator).contact.id,'a');
});
