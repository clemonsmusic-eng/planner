import type { AppState, Project } from '../types';
import { can } from './access';
import { budgetOf } from './budgets';
import { communityName, projectCommunity } from './communities';
import { toCsv } from './csv';
import { projectLabel } from './moveDay';

type Source = Pick<AppState, 'projects' | 'access' | 'teamMembers' | 'crmContacts'>;
export type HoursScope = 'active' | 'archived' | 'all';
export type HoursSort = 'name' | 'scheduledOver' | 'loggedOver' | 'missing';

const rounded = (n: number) => Math.round(n * 100) / 100;
const over = (hours: number | null, budget: number | null) =>
  hours === null || budget === null ? null : rounded(Math.max(0, hours - budget));

/** Zero is the input form's empty value. Preserve unknowns through display and export. */
function sum(values: (number | null)[]) {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? rounded(known.reduce((total, value) => total + value, 0)) : null;
}

export function projectHours(project: Project, members?: ReadonlyMap<string, string>) {
  const { inputs, schedule } = project;
  const budget = budgetOf(inputs) || null;
  // Use the published entries, including vacant roles, even when the cached
  // total predates the last edit. A person logs once across all their shifts.
  const shifts = schedule?.days.flatMap(day => day.entries) ?? [];
  const scheduled = sum(shifts.map(e => Number.isFinite(e.hours) && e.hours > 0 ? e.hours : null));
  const logs = (inputs.loggedHours ?? []).filter(l => l.memberId && Number.isFinite(l.hours) && l.hours > 0);
  const logged = sum(logs.map(l => l.hours));
  const recorded = new Set(logs.map(l => l.memberId));
  const people = new Map<string, string>();
  for (const entry of shifts) {
    const id = entry.assignedMember;
    if (id) people.set(id, members?.get(id) || entry.assignedMemberName || 'Unknown crew member');
  }
  const missingNames = [...people].filter(([id]) => !recorded.has(id)).map(([, name]) => name);
  return {
    budget, scheduled, logged, scheduledOver: over(scheduled, budget), loggedOver: over(logged, budget),
    missingNames, missing: missingNames.length, assigned: people.size,
    partial: logged !== null && missingNames.length > 0,
  };
}

export type ProjectHours = ReturnType<typeof projectHours>;

export function projectHoursReport(state: Source, options: {
  scope?: HoursScope; sort?: HoursSort; query?: string;
} = {}) {
  if (!can(state.access.level, 'viewCosts')) return null;
  const { scope = 'active', sort = 'name', query = '' } = options;
  const terms = query.toLowerCase().trim().split(/\s+/);
  const members = new Map(state.teamMembers.map(m => [m.id, m.name]));
  let historyOnly = 0;
  const rows = state.projects.flatMap(project => {
    const { inputs } = project;
    const status = inputs.status ?? 'active';
    if (status === 'draft' || (scope !== 'all' && status !== scope)) return [];
    const name = projectLabel(project);
    const projectName = inputs.projectName?.trim() || '';
    const office = projectCommunity(inputs, state.crmContacts);
    const community = (office && communityName(office)) || inputs.community?.trim() || '';
    const manager = inputs.projectManagerId ? members.get(inputs.projectManagerId) || 'Unknown PM' : '';
    const text = [name, projectName, inputs.community, community, manager].join(' ').toLowerCase();
    if (!terms.every(term => text.includes(term))) return [];
    const hours = projectHours(project, members);
    if (status === 'archived' && inputs.fromCompletedHistory &&
        hours.budget === null && hours.scheduled === null && hours.logged === null) {
      historyOnly++;
      return [];
    }
    return [{ id: project.id, name, projectName, manager, community, status, ...hours }];
  });
  rows.sort((a, b) => (sort === 'name' ? 0 : (b[sort] ?? -1) - (a[sort] ?? -1)) ||
    a.name.localeCompare(b.name) || a.projectName.localeCompare(b.projectName));
  // Keep each project's excess. Savings on a different job cannot cancel it.
  const totals = {
    budget: sum(rows.map(r => r.budget)),
    scheduled: sum(rows.map(r => r.scheduled)),
    logged: sum(rows.map(r => r.logged)),
    scheduledOver: sum(rows.map(r => r.scheduledOver)),
    loggedOver: sum(rows.map(r => r.loggedOver)),
    noBudget: rows.filter(r => r.budget === null).length,
    noSchedule: rows.filter(r => r.scheduled === null).length,
    noLogs: rows.filter(r => r.logged === null).length,
    partial: rows.filter(r => r.partial).length,
    missing: rows.reduce((total, r) => total + r.missing, 0),
  };
  return { rows, totals, historyOnly };
}

type Report = NonNullable<ReturnType<typeof projectHoursReport>>;
const numberCell = (value: number | null) => value === null ? '' : String(value);
// CSV quoting alone does not keep spreadsheet applications from running formulas.
const textCell = (text: string) => /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text) ? "'" + text : text;

export function projectHoursCsv(report: Report) {
  return toCsv([
    ['Client or project', 'Project', 'Community', 'Project manager', 'Status',
      'Budget hours', 'Published hours', 'Logged hours', 'Scheduled over budget (h)', 'Logged over budget (h)',
      'Assigned people', 'Missing time entries', 'Missing time for'],
    ...report.rows.map(row => [
      textCell(row.name), textCell(row.projectName), textCell(row.community), textCell(row.manager),
      row.status === 'archived' ? 'Completed' : 'Active',
      ...[row.budget, row.scheduled, row.logged, row.scheduledOver, row.loggedOver].map(numberCell),
      String(row.assigned), String(row.missing), textCell(row.missingNames.join(', ')),
    ]),
  ]);
}
