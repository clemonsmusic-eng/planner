import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './src/lib/scheduleTransactions';
    export * from './src/lib/scheduleDrafts';
    export { canOpenTab } from './src/lib/access';
    export { PHASE_TEMPLATES } from './src/lib/data';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { prepareSchedules, stageGenerated, preparePublication, workingScheduleState, openScheduleDrafts, canOpenTab, PHASE_TEMPLATES } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=publication.mjs').toString('base64'));

const date = '2027-01-11';
function project(id, time) {
  const inputs = {
    clientName:id, status:'active', moveType:'Inbound', targetMoveDate:date, phaseBudgets:{planning:0,packing:0,move:0,dispersals:0},
    dateOverrides:[], auction:{enabled:false}, cleanout:{enabled:false}, shiftStartTimes:[{phaseId:'phase-1',date,time}],
  };
  const entry = {id:'role-'+id,phaseId:'phase-1',date,phaseName:'Visit',shift:'AM',role:'PM',hours:4,
    assignedMember:'crew',assignedMemberName:'Sample',status:'assigned',warnings:[]};
  return { id, inputs, schedule:{ days:[{date,entries:[entry]}] }, documents:{inventory:['Box']}, checklist:{done:true} };
}
function fixture(...projects) {
  return { projects, access:{level:'pm'}, scheduleDrafts:{}, shiftTimes:{am:'09:00',pm:'13:00'},
    lists:[],phaseTemplates:PHASE_TEMPLATES,
    teamMembers:[{id:'crew',name:'Sample',maxHoursPerWeek:40,phaseRoles:{'phase-1':['PM']},availability:{Mon:'Full Day'}}] };
}
function change(state, id, time) {
  state.scheduleDrafts[id] = {base:state.projects.find(p=>p.id===id), edited:project(id,time)};
}

test('generated schedules stay separate from the project and its shared input save', () => {
  const a=project('first','09:00'), b=project('second','13:00');
  b.schedule=null;
  const state=fixture(a,b);
  const {changes}=prepareSchedules(state,a.id,{...a.inputs,isLocked:true,roomNumber:'101'},true);
  const staged=stageGenerated(state,changes);
  assert.equal(staged.projects[0].inputs.roomNumber,'101');
  assert.equal(staged.projects[0].schedule,a.schedule);
  assert.equal(staged.projects[1].schedule,null);
  assert.ok(staged.scheduleDrafts[b.id].edited.schedule);
  assert.ok(workingScheduleState({...state,...staged}).projects[1].schedule);
  const team={...state,...staged,access:{level:'team'}};
  assert.equal(workingScheduleState(team).projects[1].schedule,null);
  assert.throws(()=>preparePublication(team,[b.id]),/editable/);
  assert.equal(canOpenTab('team','staffing'),false);
  for(const level of ['admin','pm'])assert.equal(canOpenTab(level,'staffing'),true);
});

test('one release cannot use another draft to free a slot, a coordinated swap can',()=>{
  const state=fixture(project('a','09:00'),project('b','13:00'));
  change(state,'a','13:00');
  change(state,'b','09:00');
  assert.throws(()=>preparePublication(state,['a']),/overlapping/);
  const {changes,preview}=preparePublication(state,['a','b']);
  assert.deepEqual(changes.map(p=>p.inputs.shiftStartTimes[0].time),['13:00','09:00']);
  assert.match(preview[0].lines.join(' '),/1:00 PM.*Sample/);
  assert.equal(state.projects[0].inputs.shiftStartTimes[0].time,'09:00');
  change(state,'a','11:00');
  change(state,'b','11:00');
  assert.throws(()=>preparePublication(state,['a','b']),/overlapping/);
});

test('activation allows review, but archives, locks, conflicting changes and new time off stop release',()=>{
  const p=project('a','09:00');
  p.inputs.status='draft';
  const state=fixture(p);
  change(state,'a','10:00');
  assert.throws(()=>preparePublication(state,['a']),/Activate/);
  const current={...p,inputs:{...p.inputs,status:'active',roomNumber:'02'},documents:{inventory:['Lamp']}};
  state.projects=[current];
  const [result]=preparePublication(state,['a']).changes;
  assert.equal(result.inputs.roomNumber,'02');
  assert.deepEqual(result.documents,current.documents);
  state.projects=[{...current,inputs:{...current.inputs,scheduleLocked:true}}];
  assert.throws(()=>preparePublication(state,['a']),/locked/);
  state.projects=[{...current,inputs:{...current.inputs,status:'archived'}}];
  assert.throws(()=>preparePublication(state,['a']),/Activate/);
  state.projects=[{...current,schedule:null}];
  assert.throws(()=>preparePublication(state,['a']),/changed/);
  state.projects=[current];
  state.teamMembers[0].timeOff=[{startDate:date,endDate:date}];
  assert.throws(()=>preparePublication(state,['a']),/time off/);
});

test('private storage restores only the owner, survives late project sync and avoids overwriting another tab',()=>{
  const mem = new Map();
  globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const p=project('a','09:00');
  const state=fixture(p);
  change(state,'a','12:00');
  state.scheduleDrafts.a.edited.inputs.shiftNotes=[{date,phaseId:'phase-1',note:'East entrance'}];
  const first=openScheduleDrafts('one');
  assert.equal(first.write(state.scheduleDrafts),true);
  assert.doesNotMatch([...mem.values()][0],/documents|inventory|checklist|clientName/);
  assert.deepEqual(openScheduleDrafts('two').take([p]),{});
  const second=openScheduleDrafts('one');
  assert.deepEqual(second.take([]),{});
  assert(second.write({}));
  const loaded=structuredClone(p);
  loaded.inputs.phaseDateMoves=[];
  loaded.inputs.shiftNotes=[];
  loaded.inputs.roomNumber='17';
  const scheduleDrafts=second.take([loaded]);
  const {changes,preview}=preparePublication({...state,projects:[loaded],scheduleDrafts},['a']);
  assert.equal(changes[0].inputs.roomNumber,'17');
  assert.match(preview[0].lines.join(' '),/East entrance/);
  assert.equal(first.changedElsewhere(['a']),false);
  assert(second.write({}));
  assert.equal(first.changedElsewhere(['a']),true);
  assert.equal(first.changedElsewhere(['b']),false);
  assert.equal(mem.size,0);
  assert.equal(first.write(state.scheduleDrafts),false);
});

test('reloaded draft does not hide a change to the original schedule, even with fresh project data',()=>{
  const mem = new Map();
  globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const state=fixture(project('a','09:00'));
  change(state,'a','10:00');
  openScheduleDrafts('planner').write(state.scheduleDrafts);
  const projects=[project('a','11:00')];
  const scheduleDrafts=openScheduleDrafts('planner').take(projects);
  assert.throws(()=>preparePublication({...state,projects,scheduleDrafts},['a']),/changed/);
  globalThis.localStorage.setItem=()=>{throw new Error('quota')};
  assert.equal(openScheduleDrafts('new').write(state.scheduleDrafts),false);
});
