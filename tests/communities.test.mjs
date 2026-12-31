import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const {outputFiles} = await build({entryPoints:['src/lib/communities.ts'],bundle:true,format:'esm',write:false});
const {communityMembers,communityRecords,emptyGroup,projectCommunity,setMembership,communityGroupFromRow} =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const park = {id:'park',company:'West Park',contactType:'Community'};
const east = {id:'east',name:'East Court',contactType:'Community'};
const rep = {id:'s',company:' WEST  PARK ',name:'Jane',contactType:'Sales director'};
const other = {id:'x',company:'Management Co',name:'Pat',contactType:'Contact'};
const crm = [park,east,rep,other];
const ids = (c,g) => communityMembers(c,crm,g).map(m=>m.contact.id);

test('community grouping includes current company personnel without automatically appointing anyone',()=>{
  assert.deepEqual(communityRecords(crm),[east,park]);
  assert.deepEqual(ids(park),['park','s']);
  assert.ok(!communityMembers(park,crm).some(m=>m.coordinator));
  assert.deepEqual(ids(east),['east']);
  assert.equal(projectCommunity({community:'West Park'},crm),park);
  assert.equal(projectCommunity({community:'East Court'},crm),east);
  assert.equal(projectCommunity({community:'West Park Annex',contacts:[{crmId:'park'}]},crm),undefined);
});
test('roles and one coordinator per community follow the live CRM, without copying or leaking other communities',()=>{
  const group = {...setMembership(emptyGroup('park'),'x','Move coordinator'),coordinatorId:'x'};
  const people = communityMembers(park,crm,group);
  assert.equal(people.find(m=>m.coordinator).role,'Move coordinator');
  assert.equal(people.find(m=>m.coordinator).contact,other);
  assert.deepEqual(ids(east,group),['east']);
  const updated = communityMembers(park,[park,{...other,cellPhone:'7575550100'}],group);
  assert.equal(updated.find(m=>m.coordinator).contact.cellPhone,'7575550100');
  assert.ok(!communityMembers(park,[park,rep],group).some(m=>m.coordinator));
  assert.deepEqual(ids(park,setMembership(group,'s',null)),['park','x']);
  const removed=setMembership(group,'x',null);
  assert.equal(removed.coordinatorId,undefined);
  assert.deepEqual(ids(park,removed),['park','s']);
  assert.equal(other.contactType,'Contact');
});
test('identical community names require a stable project link, and renaming keeps it intact',()=>{
  const duplicate={...park,id:'p2'};
  const book=[...crm,duplicate];
  assert.equal(projectCommunity({community:'West Park'},book),undefined);
  assert.equal(projectCommunity({community:'West Park',contacts:[{crmId:'p2'}]},book),duplicate);
  assert.equal(projectCommunity({community:'Old Park',communityId:'park'},book),park);
  assert.equal(projectCommunity({community:'West Park',communityId:'deleted'},crm),undefined);
  assert.equal(communityMembers(duplicate,book).length,1);
  assert.equal(communityMembers(duplicate,book,setMembership(emptyGroup('p2'),'s','Move coordinator')).length,2);
});
test('restoring group data keeps the key authoritative and ignores invalid members',()=>{
  const raw={id:'wrong',members:[null,42,{contactId:'x',role:'Director'}],excludedIds:['park',false,'s'],coordinatorId:'x'};
  const restored=communityGroupFromRow('park',raw);
  assert.equal(restored.id,'park');
  assert.deepEqual(ids(park,restored),['park','x']);
  assert.deepEqual(ids(park,communityGroupFromRow('park',null)),['park','s']);
});
