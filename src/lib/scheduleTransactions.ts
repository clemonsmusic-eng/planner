import type { AppState, Project, ProjectInputs } from '../types';
import { generateSchedule } from './scheduling';
import { buildExternalBookings, reviewStaffing, staffingSummary } from './staffing';
import { regenerationPreview, validatePhaseDates } from './scheduleValidation';

type PlanningState = Pick<AppState, 'projects' | 'scheduleDrafts' | 'teamMembers' | 'shiftTimes' | 'phaseTemplates' | 'lists' | 'auctionSettings'>;
const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every(k => Object.hasOwnProperty.call(y, k) && equal(x[k], y[k]));
};

const scheduleKeys = [
  'phaseDateMoves', 'shiftEdits', 'addedShifts', 'removedShifts', 'shiftNotes', 'shiftStartTimes', 'dateOverrides',
] as const;

export function mergeInputDraft(base: ProjectInputs, draft: ProjectInputs, current: ProjectInputs): ProjectInputs {
  const inputs = { ...current };
  for (const key of Object.keys(draft) as (keyof ProjectInputs)[]) {
    if (key === 'isLocked' || key === 'scheduleLocked' || equal(base[key], draft[key])) continue;
    if (!equal(base[key], current[key]) && !equal(current[key], draft[key])) {
      throw new Error('Another edit changed ' + key + '. Reopen Inputs to review the latest values. Your changes have not been saved.');
    }
    Object.assign(inputs, { [key]: draft[key] });
  }
  return inputs;
}

export function mergeScheduleDraft(base: Project, edited: Project, latest: Project): Project {
  if (latest.inputs.scheduleLocked) throw new Error('The schedule is locked. Unlock it before saving.');
  if (base.id !== latest.id || edited.id !== latest.id || !equal(base.schedule, latest.schedule) ||
      [...scheduleKeys, 'targetMoveDate', 'earliestStartDate', 'phaseBudgets', 'hardDeadline', 'moveType', 'status']
        .some(k => !equal(base.inputs[k as keyof ProjectInputs], latest.inputs[k as keyof ProjectInputs]))) {
    throw new Error('This schedule changed while you were editing. Your draft is still open. Review your changes before discarding it to load the saved version.');
  }
  const inputs = { ...latest.inputs };
  for (const key of scheduleKeys) {
    if (!equal(base.inputs[key], edited.inputs[key])) Object.assign(inputs, { [key]: edited.inputs[key] });
  }
  return { ...latest, inputs, schedule: edited.schedule, updatedAt: new Date().toISOString() };
}

export function bookingContext(state: PlanningState, projectId: string) {
  return buildExternalBookings(state.projects, projectId, state.shiftTimes);
}

function conflictKeys(p: Project) {
  return new Set(p.schedule?.days.flatMap(d => d.entries.filter(e => e.status === 'conflict').map(e =>
    [e.id, e.assignedMember, e.date, e.shift, e.hours, ...e.warnings].join('|'))));
}

/** Recheck the final edit against current bookings, even for a draft opened before a sync. */
export function checkedEdit(state: PlanningState, before: Project, proposed: Project) {
  if (before.inputs.scheduleLocked) throw new Error('Unlock this schedule before making changes.');
  const bookings = bookingContext(state, before.id);
  const current = reviewStaffing(before, state.teamMembers, bookings);
  const after = reviewStaffing(proposed, state.teamMembers, bookings);
  const dateIssue = validatePhaseDates(after.inputs, after.schedule?.days ?? []);
  if (dateIssue && dateIssue !== validatePhaseDates(before.inputs, before.schedule?.days ?? [])) throw new Error(dateIssue);
  const prior = conflictKeys(current);
  const newConflicts = after.schedule?.days.flatMap(d => d.entries.filter(e => e.status === 'conflict' &&
    !prior.has([e.id, e.assignedMember, e.date, e.shift, e.hours, ...e.warnings].join('|')))) ?? [];
  if (newConflicts.length) {
    const messages = new Set(newConflicts.map(e => [e.date, e.assignedMemberName, e.warnings.join(', ') || 'Scheduling conflict'].filter(Boolean).join(' · ')));
    throw new Error('Resolve these crew conflicts before saving.\n' + [...messages].join('\n'));
  }
  return after;
}

/** Stage all results in memory. No partial writes or locks if any project fails. */
export function prepareSchedules(state: PlanningState, id: string, override?: ProjectInputs, batch = false) {
  const target = state.projects.find(p => p.id === id);
  if (!target) throw new Error('Project no longer available.');
  const requested = [target, ...state.projects.filter(p => batch && p.id !== id &&
    (p.inputs.status ?? 'active') === 'active' && !p.inputs.isLocked && !p.inputs.scheduleLocked)];
  const changes: Project[] = [];
  const preview: { title: string; lines: string[] }[] = [];
  const ids = new Set(requested.map(p => p.id));
  const reserved = state.projects.filter(p => !ids.has(p.id));
  // Draft jobs never reserve the active team's time. Show active reservations when previewing a draft.
  requested.sort((a, b) => Number(a.inputs.status === 'draft') - Number(b.inputs.status === 'draft'));
  for (const p of requested) {
    const inputs = p.id === id && override ? override : p.inputs;
    const title = inputs.clientName || inputs.projectName || 'Untitled project';
    try {
      if (p.inputs.scheduleLocked) throw new Error('Unlock the schedule first.');
      if (inputs.status === 'archived') throw new Error('Archived projects keep their existing schedules.');
      if (state.scheduleDrafts[p.id]) throw new Error('Save or discard the open schedule draft before regenerating.');
      const external = buildExternalBookings(reserved, p.id, state.shiftTimes);
      const schedule = generateSchedule(inputs, state.teamMembers, state.phaseTemplates, state.lists, external, state.auctionSettings);
      const next = { ...p, inputs, schedule, updatedAt: new Date().toISOString() };
      const lines = regenerationPreview(p.schedule, schedule, inputs);
      const { open, conflicts, overMax } = staffingSummary(schedule);
      if (open || conflicts || overMax) lines.push('Crew review needed · ' + open + ' open roles · ' + conflicts + ' conflicts · ' + overMax + ' over weekly limit');
      if (lines.length || batch) preview.push({ title, lines: lines.length ? lines : ['No changes to existing shifts.'] });
      reserved.push(next);
      changes.push(next);
    } catch (error) {
      throw new Error(title + ' — ' + (error instanceof Error ? error.message : 'Unable to make a schedule.'));
    }
  }
  return { changes, preview };
}

export function samePlanningState(a: PlanningState, b: PlanningState) {
  return (['projects', 'teamMembers', 'phaseTemplates', 'shiftTimes', 'lists', 'auctionSettings', 'scheduleDrafts'] as const)
    .every(k => equal(a[k], b[k]));
}
