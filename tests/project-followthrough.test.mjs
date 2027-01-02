import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const {outputFiles} = await build({
  stdin:{resolveDir:'src/lib',contents:`
    export * from './automations';
    export * from './moveReadiness';
    export * from './moveDay';
    export * from './projectLogistics';
    export * from './projectCloseout';
    export * from './projectDashboard';
  `}, bundle:true,write:false,format:'esm',platform:'node',
});
const { buildAutomations, moveContacts, coordinationChecks, setContractorConfirmation, contractorConfirmed,
  dashboardRows, filterDashboard, closeoutDetails, finishReviewedProject, recordMoveIssue } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text+'\n//# sourceURL=followthrough.mjs').toString('base64'));

const today = '2027-01-12', tomorrow = '2027-01-13', past = '2027-01-10', later = '2027-01-15';
const times = {am:'09:00',pm:'13:00'};
const visit = date => ({ date,entries:[{id:'s'+date,date,phaseId:'phase-5-1',role:'Mover',shift:'AM',hours:4,
  assignedMember:'m',assignedMemberName:'Alex',warnings:[]}] });
function project(id, dates, inputs={}) {
  return { id, updatedAt:past, inputs:{clientName:id, status:'active', projectManagerId:'m', targetMoveDate:tomorrow,
    moveType:'Inbound', ...inputs},schedule:dates.length?{days:dates.map(visit),suggestedDates:{}}:null };
}
function state(projects) {
  return { access:{level:'admin'},projects,teamMembers:[],scheduleDrafts:{},shiftTimes:times,automationSettings:{},
    checklistTemplate:[],automationRecords:[],supplies:[],crmContacts:[],crmRelationships:[],communityGroups:[] };
}
const contractor = () => ({ id:'mover',company:'Movers',service:'Moving',contacts:[{id:'c',role:'Driver',primary:true,
  details:{name:'Pat',cellPhone:'5555550111'}}] });
const checks = s => buildAutomations(s,today).filter(t=>t.category==='Coordination');

test('dashboard uses the next published move over the target, week boundaries and active roles',()=>{
  const items=[project('first',[past,tomorrow],{targetMoveDate:'2027-02-22'}),project('next',[],{targetMoveDate:'2027-01-18'}),
    project('later',['2027-01-19']),project('completed',[past]),project('archive',[],{status:'archived'}),
    project('unpublished',[later],{status:'draft'})];
  const s=state(items);
  const tasks=buildAutomations(s,today);
  const rows=dashboardRows(s,tasks,today);
  assert.equal(rows.length,4);
  assert.equal(rows.find(r=>r.id==='first').date,tomorrow);
  assert.equal(rows.find(r=>r.id==='next').live,false);
  assert.deepEqual(filterDashboard(rows,'Next 7 days').map(r=>r.id).sort(),['first','next']);
  assert.deepEqual(filterDashboard(rows,'Wrap-up').map(r=>r.id),['completed']);
  s.access.level='team';
  assert.deepEqual(dashboardRows(s,tasks,today),[]);
});

test('dashboard distinguishes snoozed work, move shortcuts, private drafts and critical tasks',()=>{
  const s=state([project('p',[today])]);
  const tasks=[
    {projectId:'p',status:'snoozed',due:today}, {projectId:'p',status:'done',due:past},
    {projectId:'p',status:'open',due:today,id:'p/p/today/'+today},
    {projectId:'p',status:'open',due:tomorrow,id:'upcoming'},
  ];
  const row=()=>dashboardRows(s,tasks,today)[0];
  assert.equal(row().attention,false);
  assert.equal(row().first.id,'upcoming');
  s.scheduleDrafts.p={};
  assert.equal(row().attention,true);
  tasks.push({projectId:'p',status:'open',due:later,critical:true,id:'urgent'});
  assert.equal(row().first.id,'urgent');
  assert.equal(row().due.length,1);
});

test('an all-date contractor has one actionable reminder, reset by a changed published schedule',()=>{
  const p=project('p',[tomorrow,later],{contractors:[contractor()]});
  const s=state([p]);
  const [task]=checks(s);
  assert.equal(checks(s).length,1);
  assert.equal(task.tab,'move-day');
  assert.equal(task.moveDayView,'contacts');
  assert.equal(task.critical,true);
  p.inputs.contractors=setContractorConfirmation(p,p.inputs.contractors[0],true,times);
  assert.equal(checks(s).length,0);
  p.inputs.status='archived';
  assert.ok(contractorConfirmed(p.inputs.contractors[0],p,times));
  p.inputs.status='active';
  p.schedule.days=[visit(later)];
  assert.match(checks(s)[0].detail,/Schedule changed/);
  assert.equal(checks(s)[0].eventDate,later);
});

test('independently dated work navigates to Plan and a stranded route stop needs review',()=>{
  const p=project('p',[tomorrow],{contractors:[{...contractor(),date:later}],extraStops:[
    {id:'old',name:'Family',date:past,address:'Pine St'}, {id:'missing',name:'Storage',address:'  '},
    {id:'ready',name:'Shop',address:'Main St',date:tomorrow}]});
  const s=state([p]);
  const list=checks(s);
  assert.equal(list.length,3);
  assert.equal(list.find(t=>t.title.includes('Movers')).tab,'plan');
  assert.equal(list.find(t=>t.title.includes('Family')).tab,'plan');
  assert.match(list.find(t=>t.title.includes('Family')).detail,/No published move/);
  assert.equal(list.find(t=>t.title.includes('Storage')).tab,'move-day');
  s.automationSettings={disabled:['stops','contractors']};
  assert.deepEqual(checks(s),[]);
  s.access.level='team';
  assert.deepEqual(coordinationChecks(s,p,today,[tomorrow]),[]);
});

test('community checks resolve stable contact IDs and respect blocked contacts',()=>{
  const p=project('p',[tomorrow],{communityId:'office',community:'West'});
  const s=state([p]);
  s.crmContacts=[{id:'office',contactType:'Community',company:'West'},{id:'lead',cellPhone:'5555550123'}];
  assert.match(checks(s)[0].detail,/Select/);
  s.communityGroups=[{id:'office',coordinatorId:'lead',members:[{contactId:'lead',role:'Front desk'}],excludedIds:[]}];
  assert.deepEqual(checks(s),[]);
  s.crmRelationships=[{id:'lead',status:'Do not contact'}];
  assert.match(checks(s)[0].detail,/Do not contact/);
  p.inputs.contacts=[{id:'local',crmId:'lead'}];
  const [person]=moveContacts(p,s.crmContacts,[],s.crmRelationships);
  assert.equal(person.restricted,true);
  assert.deepEqual(person.phones,[]);
  s.automationSettings={disabled:['coordinators']};
  assert.deepEqual(checks(s),[]);
});

test('hour warnings compare published and logged time separately and ignore unknown budgets',()=>{
  const p=project('p',[tomorrow],{loggedHours:[{memberId:'m',hours:6}]});
  const s=state([p]);
  const over=()=>buildAutomations(s,today).filter(t=>t.category==='Hours');
  assert.deepEqual(over(),[]);
  p.inputs.phaseBudgets={move:3};
  assert.match(over()[0].detail,/1 h over.*3 h over/);
  s.automationSettings={disabled:['hours']};
  assert.deepEqual(over(),[]);
});

test('closeout preserves files, date, plan, open issues and pending service details',()=>{
  const p=project('p',[past],{contractors:[{...contractor(),date:tomorrow}]});
  p.documents={furniture:[{id:'desk'}]};
  const s=state([p]);
  s.checklistTemplate=[{id:'sec-moveday',name:'Move day',order:1,items:[]}];
  p.checklist=recordMoveIssue(p,'sec-moveday',past,'Check lamp','lamp');
  const original=structuredClone(p);
  const review=closeoutDetails(s,p,today);
  assert.equal(review.issues[0].text,'Check lamp');
  assert.equal(review.later[0].date,tomorrow);
  assert.deepEqual(review.hours.missingNames,['Alex']);
  const completed=finishReviewedProject(s,original,today,past);
  assert.equal(completed.inputs.completedMoveDate,past);
  assert.equal(completed.inputs.status,'archived');
  assert.deepEqual(completed.schedule,p.schedule);
  assert.deepEqual(completed.documents,p.documents);
  assert.deepEqual(completed.checklist,p.checklist);
  assert.deepEqual(p,original);
});

test('closeout cannot bypass a role, unsaved schedule, changed project, future shift or incorrect date',()=>{
  const p=project('p',[past]);
  const s=state([p]);
  const old=structuredClone(p);
  const finish=()=>finishReviewedProject(s,old,today,past);
  s.access.level='pm';
  assert.equal(finish(),undefined);
  s.access.level='admin';
  s.scheduleDrafts.p={};
  assert.equal(finish(),undefined);
  delete s.scheduleDrafts.p;
  assert.equal(finishReviewedProject(s,old,today,'2027-01-05'),undefined);
  p.inputs.roomNumber='3';
  assert.equal(finish(),undefined);
  p.schedule.days.push(visit(tomorrow));
  assert.equal(finishReviewedProject(s,p,today,past),undefined);
});
