import { applyScheduleEdit, scheduleEditIssue, validTime } from './scheduleEdits';
import { startTimeLookup } from './shiftStartTimes';
import type { ExternalBookings } from './staffing';
import type { Project, TeamMember } from '../types';
import type { ShiftEditValues } from '../components/ShiftEditSheet';

type Target = { date: string; phaseId?: string };

function selected(project: Project, target: Target) {
  return project.schedule?.days.find((d) => d.date === target.date)?.entries
    .filter((e) => target.phaseId === undefined || e.phaseId === target.phaseId) ?? [];
}

function move(target: Target, values: ShiftEditValues) {
  return { kind: 'moveShift' as const, fromDate: target.date, phaseId: target.phaseId, toDate: values.date };
}

/** All three changes must apply to the exact shift(s) the editor opened. */
export function shiftEditIssue(project: Project, target: Target, values: ShiftEditValues): string | null {
  const issue = scheduleEditIssue(project, move(target, values));
  if (issue) return issue;
  if (!validTime(values.startTime)) return 'Enter a valid start time.';
  if (values.entryIds) {
    const entries = selected(project, target);
    const expected = new Set(values.entryIds);
    if (entries.length !== expected.size || entries.some((e) => !expected.has(e.id))) {
      return 'The shift has changed. Reopen it to review the latest version.';
    }
  }
  return null;
}

/**
 * Validate the entire move first. A date change alone preserves every
 * phase's own shift and start time, including on a mixed AM and PM day.
 */
export function applyShiftEdit(
  project: Project,
  target: Target,
  values: ShiftEditValues,
  teamMembers: TeamMember[],
  bookings?: ExternalBookings
): Project {
  if (shiftEditIssue(project, target, values)) return project;
  const entries = selected(project, target);
  const first = entries[0];
  const firstTime = startTimeLookup(project.inputs)(first.phaseId, target.date) ?? null;
  const changeShift = values.changeShift ?? (first.shift !== values.shift);
  const changeTime = values.changeTime ?? (firstTime !== values.startTime);

  const { date } = values;
  let next = project;
  if (date !== target.date) {
    next = applyScheduleEdit(project, move(target, values), teamMembers, bookings);
    if (next === project) return project;
  }
  for (const phaseId of new Set(entries.map((e) => e.phaseId))) {
    if (changeShift) {
      next = applyScheduleEdit(next, { kind: 'setShiftType', date, phaseId, shift: values.shift }, teamMembers, bookings);
    }
    if (changeTime) {
      next = applyScheduleEdit(next, { kind: 'setStartTime', date, phaseId, time: values.startTime }, teamMembers, bookings);
    }
  }
  return next;
}
