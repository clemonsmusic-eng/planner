import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export { prepareScheduleImport, importTargetIssue } from './src/lib/applyImport';
      export { PHASE_TEMPLATES } from './src/lib/data';
      export { generateSchedule } from './src/lib/scheduling';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { prepareScheduleImport, importTargetIssue, PHASE_TEMPLATES, generateSchedule } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=import-guards.mjs').toString('base64'));

function fixture() {
  const project = {
    id: 'p', schedule: null,
    inputs: {
      clientName: 'Example', status: 'active', moveType: 'Inbound', targetMoveDate: '2027-01-28',
      phaseBudgets: { planning: 0, packing: 0, move: 0, dispersals: 0 },
      dateOverrides: [], auction: { enabled: false }, cleanout: { enabled: false },
    },
  };
  const state = {
    access: { level: 'admin' }, projects: [project], scheduleDrafts: {}, phaseTemplates: PHASE_TEMPLATES,
    teamMembers: [{
      id: 'staff', name: 'Ben', maxHoursPerWeek: 40, timeOff: [],
      phaseRoles: { 'phase-1': ['Specialist'] }, availability: { Mon: 'Full Day' },
    }],
  };
  const row = { date: '2027-01-25', title: 'Custom task', shift: 'AM', hours: 3, note: '',
    crew: [{ name: 'Ben', role: 'Specialist' }] };
  return { project, state, row };
}

test('import rejects locked, archived or pending schedules before any writes', () => {
  const { project, state, row } = fixture();
  assert.match(importTargetIssue(undefined, {}), /select/i);
  project.inputs.scheduleLocked = true;
  assert.throws(() => prepareScheduleImport(state, project, [row]), /unlock/i);
  project.inputs.scheduleLocked = false;
  project.inputs.status = 'archived';
  assert.throws(() => prepareScheduleImport(state, project, [row]), /active or draft/i);
  project.inputs.status = 'active';
  state.scheduleDrafts.p = { base: project, edited: project };
  assert.throws(() => prepareScheduleImport(state, project, [row]), /publish or discard/i);
  assert.equal(project.schedule, null);
});

test('an imported custom title retains an approved worker through regeneration', () => {
  const { project, state, row } = fixture();
  const added = prepareScheduleImport(state, project, [row]).project;
  const entry = added.schedule.days[0].entries[0];
  assert.match(entry.phaseId, /^import-/);
  assert.equal(entry.assignedMember, 'staff');
  const regenerated = generateSchedule(added.inputs, state.teamMembers, PHASE_TEMPLATES);
  assert.equal(regenerated.days[0].entries[0].assignedMember, 'staff');
  state.teamMembers[0].phaseRoles = {};
  assert.throws(() => prepareScheduleImport(state, project, [row]), /not approved/);
});

test('one overlapping shift blocks the entire import, including a new project', () => {
  const { project, state, row } = fixture();
  const booked = prepareScheduleImport(state, project, [row]).project;
  state.projects = [booked];
  const newProject = { ...project, id: 'new' };
  assert.throws(() => prepareScheduleImport(state, newProject, [
    { ...row, date: '2027-02-01' }, row,
  ]), /overlapping shift/);
  assert.equal(newProject.schedule, null);
  assert.deepEqual(state.projects, [booked]);
});
