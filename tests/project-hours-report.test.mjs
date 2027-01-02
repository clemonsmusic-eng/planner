import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: "export * from './src/lib/projectHoursReport'; export { parseCsv } from './src/lib/csv';",
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { projectHours, projectHoursReport, projectHoursCsv, parseCsv } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=project-hours.mjs').toString('base64'));

function job(id, inputs = {}, shifts = []) {
  const entries = shifts.map(([assignedMember, hours]) => ({ assignedMember, assignedMemberName: assignedMember, hours }));
  return { id, inputs: { clientName: id, status: 'active', ...inputs },
    schedule: entries.length ? { days: [{ entries }], totalScheduledHours: 999 } : null };
}
function source(projects, level = 'pm') {
  return { projects, access: { level }, scheduleDrafts: {}, crmContacts: [],
    teamMembers: [{ id: 'm', name: 'Lee Chen' }, { id: 'b', name: 'Drew' }] };
}

test('crew hours include open roles and count missing time once across multiple shifts', () => {
  const p = job('House', {
    phaseBudgets: { planning: 1, packing: 1.25, move: 3, dispersals: 1 },
    loggedHours: [{ memberId: 'm', hours: 6.5 }, { memberId: 'b', hours: 0 }],
  }, [['m', 2], ['b', 2], ['b', 1.25], [null, 2]]);
  const state = source([p]);
  state.scheduleDrafts.House = { base: p, edited: job('House', {}, [['m', 30]]) };
  const { rows: [row], totals } = projectHoursReport(state);
  assert.deepEqual([row.budget, row.scheduled, row.logged, row.scheduledOver, row.loggedOver], [6.25, 7.25, 6.5, 1, .25]);
  assert.deepEqual([row.assigned, row.missingNames, row.partial], [2, ['Drew'], true]);
  assert.equal(totals.partial, 1);
  assert.equal(totals.missing, 1);
  assert.deepEqual(projectHours(p).missingNames, ['b']);
  assert.equal(p.schedule.totalScheduledHours, 999);
});

test('absent hours stay unknown and cannot trigger a budget overage', () => {
  const { rows, totals } = projectHoursReport(source([
    job('Blank'),
    job('Empty schedule', { phaseBudgets: { planning: 0 } }, [[null, 0]]),
    job('No budget', { loggedHours: [{ memberId: 'former', hours: 4 }] }, [['former', 8]]),
  ]));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.scheduled), [null, null, 8]);
  assert.deepEqual(rows.map(r => r.logged), [null, null, 4]);
  assert.deepEqual(totals, {
    budget: null, scheduled: 8, logged: 4, scheduledOver: null, loggedOver: null,
    noBudget: 3, noSchedule: 2, noLogs: 2, missing: 0, partial: 0,
  });
});

test('admin and PM can review active and completed work, without private drafts or history-only records', () => {
  const projects = [
    job('Current'), job('Draft', { status: 'draft' }),
    job('Past', { status: 'archived', fromCompletedHistory: true }),
    job('Recorded', { status: 'archived', fromCompletedHistory: true, loggedHours: [{ memberId: 'b', hours: 4.25 }] }),
  ];
  assert.equal(projectHoursReport(source(projects, 'team')), null);
  for (const level of ['pm', 'admin']) {
    const state = source(projects, level);
    assert.deepEqual(projectHoursReport(state).rows.map(r => r.id), ['Current']);
    const complete = projectHoursReport(state, { scope: 'archived' });
    assert.deepEqual(complete.rows.map(r => r.id), ['Recorded']);
    assert.equal(complete.totals.logged, 4.25);
    assert.equal(complete.historyOnly, 1);
    assert.equal(projectHoursReport(state, { scope: 'all' }).rows.length, 2);
  }
});

test('a project under budget does not hide another project’s excess', () => {
  const state = source([
    job('A', { phaseBudgets: { move: 16 }, loggedHours: [{ memberId: 'm', hours: 1 }] }, [['m', 2]]),
    job('B', { phaseBudgets: { move: 2 }, loggedHours: [{ memberId: 'm', hours: 2.5 }] }, [['m', 2]]),
    job('C', { phaseBudgets: { move: 5 } }, [['m', 10]]),
  ]);
  const report = projectHoursReport(state, { sort: 'loggedOver' });
  assert.deepEqual(report.rows.map(r => r.id), ['B', 'A', 'C']);
  assert.deepEqual([report.totals.loggedOver, report.totals.scheduledOver, report.totals.missing, report.totals.partial], [.5, 5, 1, 0]);
  assert.equal(projectHoursReport(state, { sort: 'scheduledOver' }).rows[0].id, 'C');
  assert.equal(projectHoursReport(state, { sort: 'missing' }).rows[0].id, 'C');
});

test('search and CSV use the same rows, escape spreadsheet formulas, and preserve absent hours as blanks', () => {
  const state = source([job('West', { projectName: '=1+1', community: 'Old', communityId: 'c', projectManagerId: 'm' }, [['b', 2]]),
    job('East', { community: 'Old' }, [['b', 40]])]);
  state.crmContacts = [{ id: 'c', company: '@Elm, "North"', contactType: 'Community' }];
  state.teamMembers[0].name = '  +Lee Chen';
  state.teamMembers[1].name = '-Drew';
  const filtered = projectHoursReport(state, { query: 'weST 1+1 Elm CHEN' });
  assert.equal(filtered.totals.scheduled, 2);
  const lines = parseCsv(projectHoursCsv(filtered));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[1], ['West', "'=1+1", "'@Elm, \"North\"", "'  +Lee Chen", 'Active', '', '2', '', '', '', '1', '1', "'-Drew"]);
  const empty = projectHoursReport(state, { query: 'no matches' });
  assert.equal(empty.totals.scheduled, null);
  assert.equal(empty.rows.length, 0);
});
