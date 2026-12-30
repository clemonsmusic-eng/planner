import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: "export * from './automations'; export * from './automationSettings';", resolveDir: 'src/lib' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { buildAutomations, defaults, normalizeSettings, projectMilestones, shiftDate } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=automation-rules.mjs').toString('base64'));

const today = '2026-12-31';
const next = '2027-01-01';
const monday = '2027-01-04';
const shiftTimes = { am: '09:00', pm: '13:00' };

function visit(date, phaseId = 'phase-5-1', assignedMember = null) {
  const entry = { phaseId, date, role: 'Mover', shift: 'AM', hours: 4, assignedMember, warnings: [] };
  return { date, entries: [entry] };
}

function project(days = [], inputs = {}, id = 'p') {
  return {
    id, inputs: { clientName: 'Test client', status: 'active', targetMoveDate: '', ...inputs },
    schedule: days.length ? { days, suggestedDates: {} } : null,
  };
}

function state(projects, extra = {}) {
  return {
    projects, shiftTimes, access: { level: 'admin' }, teamMembers: [], crmContacts: [], crmRelationships: [],
    checklistTemplate: [], scheduleDrafts: {}, supplies: [], automationRecords: [], automationSettings: defaults, ...extra,
  };
}

function record(task, status, until) {
  return { id: task.id, label: task.title, due: task.due, projectId: task.projectId, status, until };
}

test('settings reject unsafe anchors, repeated IDs and invalid limits while retaining intentional zeroes', () => {
  assert.deepEqual(normalizeSettings(null), defaults);
  const rule = { id: 'a', anchor: 'move-day', offset: -2, title: '  Call building  ', enabled: false, workdays: true };
  const settings = normalizeSettings({
    horizon: NaN, leadDays: -1, staleDays: 1.5, stockLimit: 0, disabled: ['crm', false],
    custom: [null, rule, { ...rule, title: 'Again' }, { ...rule, id: 'b', anchor: 'constructor' },
      { ...rule, id: 'c', title: ' ' }, { ...rule, id: 'd', offset: -366 }],
  });
  assert.deepEqual(settings, {
    ...defaults, stockLimit: 0, disabled: ['crm'],
    custom: [{ ...rule, title: 'Call building' }, { ...rule, id: 'd', title: 'Call building', offset: 0 }],
  });
});

test('calendar and workday offsets cross year, leap day and daylight saving boundaries', () => {
  assert.equal(shiftDate(today, 1), next);
  assert.equal(shiftDate(next, 1, true), monday);
  assert.equal(shiftDate(monday, -1, true), next);
  assert.equal(shiftDate('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftDate('2027-03-12', 1, true), '2027-03-15');
  assert.equal(shiftDate('2027-11-08', -1), '2027-11-07');
  assert.deepEqual(buildAutomations(state([project()]), '2027-02-31'), []);
});

test('custom reminders follow published visit days once each, with separate target and final-pack anchors', () => {
  const p = project([
    visit(monday), visit(next, 'phase-4-1'), visit(today, 'phase-1'), visit('2027-01-02', 'phase-4-2'),
    visit('2027-02-31'), { date: '2027-01-03', entries: [] },
  ], { targetMoveDate: '2027-01-06' });
  p.schedule.days[0].entries.push(...visit(monday, 'phase-5-2').entries);
  const milestones = projectMilestones(p, shiftTimes);
  assert.deepEqual(milestones, {
    'first-visit': [today], 'each-visit': [today, next, '2027-01-02', monday], 'final-pack': ['2027-01-02'],
    'move-day': [monday], 'last-shift': [monday], target: ['2027-01-06'],
  });
  const custom = [
    { id: 'confirm', title: 'Reserve elevator', anchor: 'move-day', offset: -1, workdays: true },
    { id: 'check', title: 'Check in', anchor: 'each-visit', offset: 0 },
    { id: 'off', title: 'Disabled', anchor: 'target', enabled: false },
  ];
  const tasks = buildAutomations(state([p], { automationSettings: { custom } }), today).filter(t => t.category === 'Custom');
  assert.equal(tasks.length, 5);
  assert.equal(tasks.find(t => t.title === 'Reserve elevator').due, next);
  assert.deepEqual(tasks.filter(t => t.title === 'Check in').map(t => t.due), milestones['each-visit']);
});

test('only published moves generate messages and rescheduling never inherits the old confirmation', () => {
  const p = project([visit(monday)], { targetMoveDate: next });
  const edited = project([visit('2027-01-07')]);
  const input = state([p], { scheduleDrafts: { p: { base: p, edited } } });
  const before = structuredClone(input);
  const tasks = buildAutomations(input, today);
  assert.deepEqual(buildAutomations(input, today), tasks);
  assert.deepEqual(input, before);
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length);
  const original = tasks.find(t => t.message === 'confirmation');
  assert.equal(original.eventDate, monday);
  assert.equal(original.due, '2026-12-28');
  assert.ok(!tasks.some(t => t.message === 'tomorrow'));
  input.automationRecords = [record(original, 'done')];
  assert.equal(buildAutomations(input, today).find(t => t.id === original.id).status, 'done');
  const rescheduled = buildAutomations({ ...input, projects: [edited] }, today);
  assert.ok(!rescheduled.some(t => t.id === original.id));
  assert.equal(rescheduled.find(t => t.message === 'confirmation').status, 'open');
  const unpublished = buildAutomations({ ...input, projects: [project([], { targetMoveDate: next })] }, today);
  assert.ok(!unpublished.some(t => t.message));
  assert.ok(unpublished.some(t => t.tab === 'schedule' && /draft/i.test(t.detail)));
});

test('the horizon includes deadlines on its final day and day-before reminders roll into Move Day', () => {
  const input = state([project([visit(next), visit(monday), visit('2027-01-05')])],
    { automationSettings: { horizon: 2, leadDays: 2 } });
  const tasks = buildAutomations(input, today);
  assert.deepEqual(tasks.filter(t => t.message).map(t => [t.message, t.eventDate, t.due]),
    [['tomorrow', next, today], ['confirmation', monday, '2027-01-02']]);
  const dayOf = buildAutomations(input, next).filter(t => t.eventDate === next);
  assert.equal(dayOf.filter(t => t.tab === 'move-day' && !t.message).length, 1);
  assert.ok(!dayOf.some(t => t.message));
  const disabled = { ...input.automationSettings, disabled: ['tomorrow', 'confirmation', 'staffing'] };
  assert.ok(!buildAutomations({ ...input, automationSettings: disabled }, today).some(t => t.message || t.tab === 'staffing'));
});

test('an enabled confirmation remains due on the day before the move if day-before reminders are disabled', () => {
  const input = state([project([visit(next)])], { automationSettings: { disabled: ['tomorrow'], leadDays: 1 } });
  const alerts = buildAutomations(input, today).filter(t => t.tab === 'move-day' && t.message);
  assert.deepEqual(alerts.map(t => [t.message, t.due]), [['confirmation', today]]);
  assert.ok(!buildAutomations(input, next).some(t => t.message === 'confirmation'));
});

test('snoozes expire on the selected day and cannot hide critical or unresolved staffing issues', () => {
  const input = state([project([visit(monday)])]);
  const crew = (date = today) => buildAutomations(input, date).find(t => t.tab === 'staffing');
  const task = crew();
  input.automationRecords = [record(task, 'snoozed', next)];
  assert.equal(crew().status, 'snoozed');
  assert.equal(crew().until, next);
  assert.equal(crew(next).status, 'open');
  input.automationRecords = [record(task, 'snoozed', 'invalid')];
  assert.equal(crew().status, 'open');
  input.automationRecords = [record(task, 'done')];
  assert.equal(crew().status, 'open');
  input.automationRecords = [record(task, 'snoozed', '2027-01-06')];
  const urgent = crew('2027-01-03');
  assert.ok(urgent.critical);
  assert.equal(urgent.status, 'open');
});

test('staffing checks cover hours worked earlier in the week and overlaps on other active projects', () => {
  const member = { id: 'm', name: 'Crew', phaseRoles: { 'phase-5-1': ['Mover'] },
    availability: { Thu: 'Full Day', Fri: 'Full Day' }, maxHoursPerWeek: 6 };
  const p = project([visit(today, 'phase-5-1', 'm'), visit(next, 'phase-5-1', 'm')]);
  const other = project([visit(next, 'phase-5-1', 'm')], { status: 'draft' }, 'other');
  const input = state([p, other], { teamMembers: [member] });
  const staffing = () => buildAutomations(input, next).filter(t => t.tab === 'staffing');
  assert.equal(staffing().length, 1);
  assert.match(staffing()[0].detail, /weekly limit/);
  member.maxHoursPerWeek = 12;
  assert.deepEqual(staffing(), []);
  other.inputs.status = 'active';
  assert.deepEqual(staffing().map(t => t.critical), [true, true]);
  assert.match(staffing()[0].detail, /overlap/);
});

test('checklist deadlines respect overrides, completion, service gates, exclusions and invalid dates', () => {
  const p = project([], { targetMoveDate: '2027-02-31', hardDeadline: next });
  const item = { anchor: 'hard-deadline', offsetDays: 0, offsetMode: 'calendar', owner: 'PM' };
  const items = [
    { ...item, id: 'future', text: 'Inspect' }, { ...item, id: 'due', text: 'Call' },
    { ...item, id: 'done', text: 'Sent' }, { ...item, id: 'excluded', text: 'Removed' },
    { ...item, id: 'optional', requires: 'auction', text: 'Auction' },
    { ...item, id: 'bad', anchor: 'move-day', text: 'Undated' },
  ];
  p.checklist = { itemStates: { done: { done: true }, due: { dueDateOverride: '2026-12-30' } }, excludedItemIds: ['excluded'] };
  const input = state([p], { checklistTemplate: [{ id: 'work', name: 'Work', order: 1, items }] });
  const task = buildAutomations(input, today).find(t => t.category === 'Checklist');
  assert.equal(task.due, '2026-12-30');
  assert.deepEqual(task.checklist.map(i => [i.id, i.status]), [['due', 'overdue'], ['future', 'due-soon']]);
});

test('preparation distinguishes inbound projects and identifies a superseded floor plan without editing inventory', () => {
  const p = project([visit(next)], { moveType: 'Inbound', community: 'Lake', contacts: [{ id: 'local', crmId: 'contact' }] });
  p.documents = {
    floorPlans: [{ id: 'old', addedAt: '2026-12-21' }, { id: 'new', addedAt: '2026-12-23' }],
    finalInventory: { source: { id: 'old' }, items: [{ name: 'Table' }] },
  };
  const input = state([p], { crmContacts: [{ id: 'contact', cellPhone: '555-123-4567' }] });
  const prep = () => buildAutomations(input, today).filter(t => t.category === 'Preparation');
  const before = structuredClone(p);
  const issue = prep().find(t => t.tab === 'inputs');
  assert.ok(issue.critical);
  assert.match(issue.detail, /destination.*room/);
  assert.doesNotMatch(issue.detail, /origin|phone/);
  assert.match(prep().find(t => t.tab === 'floorplans').detail, /newer/i);
  assert.deepEqual(p, before);
  Object.assign(p.inputs, { roomNumber: '23', destinationAddress: 'Example St' });
  p.documents.finalInventory.source.id = 'new';
  assert.deepEqual(prep(), []);
  p.documents.floorPlans.pop();
  assert.match(prep()[0].detail, /no longer attached/i);
});

test('closeout waits for the last shift, and post-move messages follow only the final published move', () => {
  const p = project([visit(today), visit(next), visit(monday, 'phase-6', 'worker')]);
  const input = state([p], { scheduleDrafts: { p: { base: p, edited: p } } });
  const pending = buildAutomations(input, '2027-01-02');
  assert.ok(!pending.some(t => t.closeout));
  assert.deepEqual(pending.filter(t => t.message).map(t => [t.message, t.due]), [
    ['follow-up', '2027-01-02'], ['thank-you', '2027-01-03'], ['review', '2027-01-08'],
  ]);
  const completion = buildAutomations(input, '2027-01-05').find(t => t.closeout);
  assert.match(completion.detail, /without logged hours/);
  assert.match(completion.detail, /unpublished/);
  assert.equal(completion.eventDate, next);
  p.checklist = { itemStates: { 'da-1': { done: true } } };
  p.inputs.status = 'archived';
  assert.deepEqual(buildAutomations(input, '2027-01-05'), []);
  p.inputs.completedMoveDate = next;
  assert.deepEqual(buildAutomations(input, '2027-01-05').map(t => t.message), ['thank-you', 'review']);
  assert.deepEqual(buildAutomations(input, '2027-02-01'), []);
  p.inputs.completedMoveDate = '2027-02-31';
  assert.deepEqual(buildAutomations(input, '2027-01-05'), []);
  p.inputs.completedMoveDate = next;
  p.inputs.fromCompletedHistory = true;
  assert.deepEqual(buildAutomations(input, '2027-01-05'), []);
});

test('CRM prioritizes explicit appointments and ignores opt-outs, orphaned links, inactivity and notes', () => {
  const past = [{ kind: 'Call', date: '2026-11-29' }, { kind: 'Visit', date: '2026-11-30' }, { kind: 'Note', date: today }];
  const rows = [
    { id: 'booked', followUpDate: next, followUpNote: 'Call office' }, { id: 'stale' },
    { id: 'blocked', status: 'Do not contact', followUpDate: today }, { id: 'inactive', status: 'Inactive' },
    { id: 'orphan', followUpDate: today }, { id: 'note', activities: [{ kind: 'Note', date: '2026-11-29' }] },
    { id: 'later', followUpDate: '2027-04-01' },
  ].map(row => ({ activities: past, ...row }));
  const input = state([], { crmRelationships: rows,
    crmContacts: rows.filter(r => r.id !== 'orphan').map(r => ({ id: r.id, name: r.id })) });
  const tasks = buildAutomations(input, today);
  assert.deepEqual(tasks.map(t => [t.contactId, t.due]), [['stale', '2026-12-30'], ['booked', next]]);
  assert.equal(tasks[1].detail, 'Call office');
  input.automationRecords = [record(tasks[1], 'done')];
  rows.find(r => r.id === 'booked').followUpDate = monday;
  assert.equal(buildAutomations(input, today).find(t => t.contactId === 'booked').status, 'open');
  input.automationSettings = { disabled: ['crm'], staleDays: 31 };
  assert.deepEqual(buildAutomations(input, today).map(t => [t.contactId, t.due]), [['stale', today]]);
  rows.find(r => r.id === 'stale').activities = [{ kind: 'Email', date: today }];
  assert.deepEqual(buildAutomations(input, today), []);
});

test('stock warnings include prior usage, ignore equipment and untouched defaults, and clear after restocking', () => {
  const p = project([], { status: 'archived' });
  p.documents = { supplyUsage: [{ supplyId: 'tape', quantity: 5 }, { supplyId: 'boxes', quantity: 3 }] };
  const supplies = [
    { id: 'boxes', name: 'Boxes', consumable: true, stocked: 6 },
    { id: 'tape', name: 'Tape', consumable: true, stocked: 4 },
    { id: 'drill', name: 'Drill', consumable: false, stocked: 1 },
    { id: 'unused', name: 'Unused', consumable: true, stocked: 0 },
  ];
  const input = state([p], { supplies });
  const tasks = buildAutomations(input, today);
  assert.deepEqual(tasks.map(t => t.subject), ['Tape', 'Boxes']);
  assert.ok(tasks[0].critical);
  assert.match(tasks[0].detail, /-1 units available/);
  supplies[1].stocked = 9;
  input.automationSettings = { stockLimit: 0 };
  assert.deepEqual(buildAutomations(input, today), []);
});

test('role restrictions exclude administrative reminders for managers and all reminders for crew', () => {
  const input = state([project([visit(next)])], {
    crmContacts: [{ id: 'id', name: 'Contact' }], crmRelationships: [{ id: 'id', followUpDate: today }],
    supplies: [{ id: 'boxes', name: 'Boxes', consumable: true, stocked: 1 }],
  });
  const privateGroups = ['Supplies', 'Messages', 'CRM'];
  const admin = buildAutomations(input, today);
  assert.ok(privateGroups.every(group => admin.some(t => t.category === group)));
  input.access.level = 'pm';
  const pm = buildAutomations(input, today);
  assert.ok(pm.some(t => t.tab === 'staffing'));
  assert.ok(!pm.some(t => privateGroups.includes(t.category)));
  input.access.level = 'team';
  assert.deepEqual(buildAutomations(input, today), []);
});
test('changing a published time needs a fresh confirmation but adding another mover does not', () => {
  const p = project([visit(monday)]);
  const input = state([p]);
  const notice = () => buildAutomations(input, today).find(t => t.message === 'confirmation');
  input.automationRecords = [record(notice(), 'done')];
  p.schedule.days[0].entries.push(...visit(monday).entries);
  assert.equal(notice().status, 'done');
  p.inputs.shiftStartTimes = [{ phaseId: 'phase-5-1', date: monday, time: '10:15' }];
  assert.equal(notice().status, 'open');
});

test('completing a CRM follow-up starts a fresh inactivity window without treating the note as a call', () => {
  const input = state([], { crmContacts: [{ id: 'office', company: 'Test Office' }],
    crmRelationships: [{ id: 'office', followUpDate: '', activities: [
      { date: '2026-09-16', kind: 'Call' }, { date: today, kind: 'Note', completedFollowUp: true },
    ] }] });
  assert.deepEqual(buildAutomations(input, today), []);
  const [reminder] = buildAutomations(input, '2027-01-30');
  assert.equal(reminder.due, '2027-01-30');
  assert.match(reminder.detail, /Sep 16, 2026/);
});

test('a completed first visit alone does not suggest archiving an active project', () => {
  const input = state([project([visit('2026-12-10', 'phase-1')])]);
  assert.ok(!buildAutomations(input, today).some(t => t.closeout));
});
