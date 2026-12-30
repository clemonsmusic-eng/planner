import type { AppState, Project } from '../types';
import type { DragPayload } from '../components/ScheduleCalendar';
import type { ShiftEditValues } from '../components/ShiftEditSheet';
import { can } from './access';
import { applyShiftEdit, shiftEditIssue } from './applyShiftEdit';
import { bookingContext, checkedEdit, workingScheduleState } from './scheduleTransactions';

export function calendarEditable(project: Project) {
  return (project.inputs.status ?? 'active') === 'active' && !project.inputs.fromCompletedHistory && !project.inputs.scheduleLocked;
}

/** Resolve against the latest draft at drop time. A drag changes only the date. */
export function calendarEdit(
  state: AppState,
  target: Pick<DragPayload, 'date' | 'projectId' | 'phaseId' | 'entryIds'>,
  change: string | ShiftEditValues,
): Project | null {
  const saved = state.projects.find(p => p.id === target.projectId);
  if (!can(state.access.level, 'editSchedule') || !saved || !calendarEditable(saved)) {
    throw new Error('This schedule is read-only.');
  }
  const working = workingScheduleState(state);
  const project = working.projects.find(p => p.id === saved.id)!;
  const shift = project.schedule?.days.find(day => day.date === target.date)?.entries
    .find(row => row.phaseId === target.phaseId && row.id === target.entryIds?.[0]);
  if (!target.phaseId || !target.entryIds?.length || !shift || !calendarEditable(project)) {
    throw new Error('Reopen the shift to review the latest version.');
  }
  const values: ShiftEditValues = typeof change === 'string'
    ? { date: change, entryIds: target.entryIds, shift: shift.shift, startTime: null, changeShift: false, changeTime: false }
    : { ...change, entryIds: target.entryIds };
  const issue = shiftEditIssue(project, target, values);
  if (issue) throw new Error(issue);
  const next = applyShiftEdit(project, target, values, working.teamMembers, bookingContext(working, project.id));
  return next === project ? null : checkedEdit(working, project, next);
}

/** Lay simultaneous shifts side by side while leaving isolated shifts full width. */
export function hourColumns<T>(shifts: { item: T; top: number; height: number }[]) {
  const sorted = [...shifts].sort((a, b) => a.top - b.top || b.height - a.height);
  const placed: { item: T; top: number; height: number; column: number; columns: number }[] = [];
  let start = 0;
  let ends: number[] = [];
  function finish() {
    for (let i = start; i < placed.length; i++) placed[i].columns = ends.length;
    start = placed.length;
    ends = [];
  }
  for (const shift of sorted) {
    if (ends.every(end => end <= shift.top)) finish();
    let column = ends.findIndex(end => end <= shift.top);
    if (column < 0) column = ends.length;
    ends[column] = shift.top + shift.height;
    placed.push({ ...shift, column, columns: 1 });
  }
  finish();
  return placed;
}
