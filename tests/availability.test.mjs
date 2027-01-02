import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/lib/availability';
      export * from './src/lib/availabilityImpact';
      export { crewOptions, reviewStaffing } from './src/lib/staffing';
      export { generateSchedule } from './src/lib/scheduling';
      export { PHASE_TEMPLATES } from './src/lib/data';
    `, resolveDir: process.cwd(),
  }, bundle:true, format:'esm', platform:'node', write:false,
});
const { availabilityForDate, coversShift, datesOverlap, overrideError, validOverride,
  newlyUnavailable, reviewStaffing, crewOptions, generateSchedule, PHASE_TEMPLATES } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=availability.mjs').toString('base64'));

const date = '2027-01-04';
const change = {id:'a', startDate:date, endDate:date, slot:'AM'};
const custom = {...change, slot:'Custom', startTime:'10:15', endTime:'14:30'};
const week = {Mon:'Full Day', Tue:'AM', Wed:'Unavailable', Thu:'PM', Fri:'Full Day', Sat:'Unavailable', Sun:'Unavailable'};
const person = (overrides=[], timeOff=[]) => ({
  id:'m', name:'Test', availability:{...week,overrides}, timeOff,
  phaseRoles: Object.fromEntries(PHASE_TEMPLATES.map(p => [p.id,['PM']])),maxHoursPerWeek:40,
});
const entry = {date, phaseId:'phase-1', shift:'AM', role:'PM', hours:2, assignedMember:'m'};
const project = {id:'p',inputs:{clientName:'Example',status:'active',shiftStartTimes:[{date,phaseId:'phase-1',time:'10:15'}]},
  schedule:{days:[{date,entries:[entry]}]}};

test('temporary availability covers inclusive dates, selected weekdays and extra workdays, then expires', () => {
  const row = {...change, startDate:'2027-03-07',endDate:'2027-03-21',days:['Sun','Wed'],slot:'Full Day'};
  const worker = person([row]);
  const slot = d => availabilityForDate(worker,d).slot;
  assert.equal(slot('2027-02-28'),'Unavailable');
  assert.equal(slot('2027-03-07'),'Full Day');
  assert.equal(slot('2027-03-10'),'Full Day');
  assert.equal(slot('2027-03-11'),'PM');
  assert.equal(slot('2027-03-14'),'Full Day');
  assert.equal(slot('2027-03-21'),'Full Day');
  assert.equal(slot('2027-03-28'),'Unavailable');
  assert.equal(worker.availability.Sun,'Unavailable');
  assert.equal(availabilityForDate(person([change],[{startDate:date,endDate:date}]),date).slot,'Time off');
});

test('overlap checks consider actual dates and weekdays, allow self-edit and reject invalid changes', () => {
  const span = {...change,endDate:'2027-01-15',days:['Tue']};
  const second = {...change,id:'b',endDate:'2027-01-12',days:['Mon']};
  assert.equal(datesOverlap(span,second),false);
  assert.equal(overrideError(second,[span]),'');
  assert.match(overrideError({...second,days:['Tue']},[span]),/overlaps/);
  assert.equal(overrideError({...span,slot:'PM'},[span]),'');
  assert.equal(validOverride({...change,days:['Tue']}),false);
  assert.equal(validOverride({...change,endDate:'2027-02-30'}),false);
  assert.equal(validOverride({...change,startDate:'2027-01-05'}),false);
  assert.equal(validOverride({...custom,endTime:'08:00'}),false);
  assert.equal(validOverride({...custom,endTime:'24:45'}),false);
  assert.equal(validOverride(custom),true);
});

test('custom hours and afternoon boundaries cover entire shifts, including start edits', () => {
  const window = availabilityForDate(person([custom]),date);
  assert(coversShift(window,615,870,'13:00'));
  assert(!coversShift(window,615,871,'13:00'));
  assert(!coversShift(window,614,870,'13:00'));
  assert(coversShift({slot:'AM'},615,750,'12:30'));
  assert(!coversShift({slot:'AM'},615,751,'12:30'));
  assert(coversShift({slot:'PM'},750,900,'12:30'));
  assert(!coversShift({slot:'PM'},749,900,'12:30'));
  const existing = {...project,schedule:null};
  assert.equal(crewOptions(entry,[person([custom])],existing,{}).length,1);
  assert.equal(crewOptions({...entry,hours:4.5},[person([custom])],existing,{}).length,0);
  assert.equal(crewOptions(entry,[person([custom])],undefined,{}).length,0);
});

test('new restrictions flag current bookings without rewriting the published assignment', () => {
  const next = person([{...change,slot:'PM'}]);
  const reviewed = reviewStaffing(project,[next]).schedule.days[0].entries[0];
  assert.equal(reviewed.status,'conflict');
  assert.match(reviewed.warnings[0],/temporary availability/);
  assert.equal(reviewed.assignedMember, 'm');
  const state = {projects:[project],scheduleDrafts:{p:{edited:{...project}}},shiftTimes:{am:'09:00',pm:'13:00'}};
  const affected = newlyUnavailable(state,person(),next,date);
  assert.deepEqual(affected.map(a=>a.draft),[false,true]);
  assert.equal(newlyUnavailable(state,next,next,date).length,0);
  assert.equal(newlyUnavailable(state,person(),next,'2027-01-05').length,0);
  assert.equal(reviewStaffing(project,[person()]).schedule.days[0].entries[0].status,'assigned');
  assert.equal(entry.status,undefined);
});

test('automatic staffing uses a one-off workday and skips a custom window too short for move day', () => {
  const inputs = { status:'active', moveType:'Full Move', flexibilityLevel:'Low', earliestStartDate:'2026-12-01', targetMoveDate:date,
    clientTimePreference:'AM', phaseBudgets:{planning:4,packing:42,move:18,dispersals:0},
    dateOverrides:[], auction:{enabled:false}, cleanout:{enabled:false} };
  const generate = (worker) => generateSchedule(inputs,[worker],PHASE_TEMPLATES);
  const changed = person([{...custom,startTime:'18:00',endTime:'19:00'}]);
  assert.notEqual(generate(changed).suggestedDates.moveDay,date);
  const extra = person([{...change,slot:'Full Day'}]);
  extra.availability.Mon = 'Unavailable';
  const result = generate(extra);
  assert.equal(result.suggestedDates.moveDay,date);
  assert(result.days.find(day=>day.date===date).entries.some(e => e.assignedMember==='m'));
});
