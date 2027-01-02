import type { AppState } from '../types';
import { shiftDate, type TaskWithStatus } from './automations';
import { communityName, projectCommunity } from './communities';
import { validDate } from './crmRelationships';
import { projectLabel, publishedMoves } from './moveDay';

export const dashboardFilters = ['All active', 'Next 7 days', 'Needs attention', 'Wrap-up'] as const;
export type DashboardFilter = typeof dashboardFilters[number];

export function dashboardRows(state: AppState, tasks: TaskWithStatus[], today: string) {
  if (state.access.level === 'team') return [];
  const dueSoon = shiftDate(today,6);
  const active = state.projects.filter(p => (p.inputs.status ?? 'active') === 'active');
  const byProject = new Map<string, TaskWithStatus[]>();
  for (const task of tasks) {
    if (task.status !== 'open' || !task.projectId) continue;
    // Today’s shortcut is informational. It is already on Home.
    if (task.id === 'p/' + task.projectId + '/today/' + today) continue;
    const projectTasks = byProject.get(task.projectId) ?? [];
    projectTasks.push(task);
    byProject.set(task.projectId, projectTasks);
  }
  const managerNames = new Map(state.teamMembers.map(m => [m.id, m.name]));
  return active.map(project => {
    const { id, inputs } = project;
    const visits = publishedMoves([project], state.shiftTimes);
    const next = visits.find(v => v.date >= today);
    const last = visits[visits.length - 1];
    const target = !last && validDate(inputs.targetMoveDate) ? inputs.targetMoveDate : '';
    const date = next?.date || target || last?.date || '';
    const live = !!next;
    const checks = byProject.get(id) ?? [];
    const due = checks.filter(t => t.critical || t.due <= today);
    const urgent = due.filter(t => t.critical).length;
    const wrap = checks.find(t => t.closeout);
    const week = !!date && date >= today && date <= dueSoon;
    const draft = !!state.scheduleDrafts[id];
    const attention = due.length > 0 || draft;
    const community = projectCommunity(inputs,state.crmContacts);
    return {
      id, updatedAt:project.updatedAt, name:projectLabel(project), community:community ? communityName(community) : inputs.community,
      manager:inputs.projectManagerId && managerNames.get(inputs.projectManagerId),
      live, date, target, attention, urgent, wrap, week, draft,
      checks, due, first:due.find(t => t.critical) ?? due[0] ?? checks[0],
    };
  }).sort((a,b) => b.urgent - a.urgent || Number(b.week) - Number(a.week) ||
    Number(b.attention) - Number(a.attention) || (a.date || '9999').localeCompare(b.date || '9999') ||
    a.name.localeCompare(b.name));
}

export function filterDashboard(rows: ReturnType<typeof dashboardRows>, filter: DashboardFilter) {
  if (filter === 'All active') return rows;
  return rows.filter(row => filter === 'Needs attention' ? row.attention : filter === 'Wrap-up' ? row.wrap : row.week);
}
