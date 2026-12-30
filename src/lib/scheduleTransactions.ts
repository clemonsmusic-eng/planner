import type { AppState, Project, ProjectInputs, ScheduleEntry } from '../types';
import { can } from './access';
import { shiftTimeRange } from './dateUtils';
import { startTimeLookup } from './shiftStartTimes';
import { generateSchedule } from './scheduling';
import { buildExternalBookings, reviewStaffing, staffingSummary } from './staffing';
import { regenerationPreview, validatePhaseDates } from './scheduleValidation';

type PlanningState = Pick<AppState, 'projects' | 'scheduleDrafts' | 'teamMembers' | 'shiftTimes' | 'phaseTemplates' | 'lists' | 'auctionSettings'>;
const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  // JSON omits optional undefined fields on reload and cloud round trips.
  return Object.keys(x).every(k => equal(x[k], y[k])) && Object.keys(y).every(k => k in x || y[k] === undefined);
};

export const scheduleKeys = [
  'phaseDateMoves', 'shiftEdits', 'addedShifts', 'removedShifts', 'shiftNotes', 'shiftStartTimes', 'dateOverrides',
] as const;

export const planningKeys = [
  ...scheduleKeys, 'targetMoveDate', 'earliestStartDate', 'phaseBudgets', 'hardDeadline', 'moveType', 'status',
] as const;

/** A read-only projection for editors. Never send this project list to storage or sync. */
export function workingScheduleState(state: AppState): AppState {
  if (!Object.keys(state.scheduleDrafts).length || !can(state.access.level, 'editSchedule')) return state;
  const projects = state.projects.map(project => {
    const draft = state.scheduleDrafts[project.id];
    if (!draft || project.inputs.status === 'archived') return project;
    const inputs = { ...project.inputs };
    for (const key of scheduleKeys) Object.assign(inputs, { [key]: draft.edited.inputs[key] });
    return { ...project, inputs, schedule: draft.edited.schedule };
  });
  return { ...state, projects };
}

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

export function planningInputsChanged(base: ProjectInputs, latest: ProjectInputs) {
  return planningKeys.some(k => {
    if (k === 'status' && base.status === 'draft' && latest.status === 'active') return false;
    // Project loading backfills empty edit lists on previously untouched plans.
    if (k === 'phaseDateMoves' || k === 'shiftNotes') return !equal(base[k] ?? [], latest[k] ?? []);
    return !equal(base[k], latest[k]);
  });
}

export function mergeScheduleDraft(base: Project, edited: Project, latest: Project): Project {
  if (latest.inputs.scheduleLocked) throw new Error('The schedule is locked. Unlock it before saving.');
  if (base.id !== latest.id || edited.id !== latest.id || !equal(base.schedule, latest.schedule) ||
      planningInputsChanged(base.inputs, latest.inputs)) {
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

function conflictKey(project: Project) {
  const start = startTimeLookup(project.inputs);
  return (e: ScheduleEntry) => [
    e.id, e.assignedMember, e.role, e.date, e.shift, start(e.phaseId, e.date), e.hours, ...e.warnings,
  ].join('|');
}

/** Recheck the final edit against current bookings, even for a draft opened before a sync. */
export function checkedEdit(state: PlanningState, before: Project, proposed: Project, priorState = state) {
  if (before.inputs.scheduleLocked) throw new Error('Unlock this schedule before making changes.');
  const bookings = bookingContext(state, before.id);
  const priorBookings = priorState === state ? bookings : bookingContext(priorState, before.id);
  const current = reviewStaffing(before, priorState.teamMembers, priorBookings);
  const after = reviewStaffing(proposed, state.teamMembers, bookings);
  const dateIssue = validatePhaseDates(after.inputs, after.schedule?.days ?? []);
  if (dateIssue && dateIssue !== validatePhaseDates(before.inputs, before.schedule?.days ?? [])) throw new Error(dateIssue);
  const previousKey = conflictKey(current), nextKey = conflictKey(after);
  const prior = new Set(current.schedule?.days.flatMap(d => d.entries.filter(e => e.status === 'conflict').map(previousKey)));
  const newConflicts = after.schedule?.days.flatMap(d => d.entries.filter(e => e.status === 'conflict' &&
    !prior.has(nextKey(e)))) ?? [];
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
  const requested = [target, ...state.projects.filter(p => batch && p.id !== id && !state.scheduleDrafts[p.id] &&
    (p.inputs.status ?? 'active') === 'active' && !p.inputs.isLocked && !p.inputs.scheduleLocked)];
  const changes: Project[] = [];
  const preview: { title: string; lines: string[] }[] = [];
  const ids = new Set(requested.map(p => p.id));
  const reserved = state.projects.filter(p => !ids.has(p.id))
    .map(p => {
      const draft = state.scheduleDrafts[p.id];
      return draft ? { ...draft.edited, inputs: { ...draft.edited.inputs, status: p.inputs.status } } : p;
    });
  // Draft jobs never reserve the active team's time. Show active reservations when previewing a draft.
  requested.sort((a, b) => Number(a.inputs.status === 'draft') - Number(b.inputs.status === 'draft'));
  for (const p of requested) {
    const inputs = p.id === id && override ? override : p.inputs;
    const title = inputs.clientName || inputs.projectName || 'Untitled project';
    try {
      if (p.inputs.scheduleLocked) throw new Error('Unlock the schedule first.');
      if (inputs.status === 'archived') throw new Error('Archived projects keep their existing schedules.');
      if (state.scheduleDrafts[p.id]) throw new Error('Publish or discard the open schedule draft before regenerating.');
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

/** List the exact changes a crew member would see, including time-only and note-only edits. */
function publishPreview(before: Project, after: Project, times: AppState['shiftTimes']) {
  function visits(project: Project) {
    const start = startTimeLookup(project.inputs);
    const result = new Map<string, string>();
    for (const day of project.schedule?.days ?? []) {
      for (const e of day.entries) {
        const key = [e.date, e.phaseId, e.shift, e.hours].join('/');
        const range = shiftTimeRange(e.shift, e.hours, times, start(e.phaseId, e.date));
        const note = project.inputs.shiftNotes?.find(n => n.date === e.date && n.phaseId === e.phaseId)?.note;
        const prefix = result.get(key) ?? [e.date, e.phaseName, range, note].filter(Boolean).join(' · ');
        result.set(key, prefix + ' · ' + (e.assignedMemberName || 'Open') + ' (' + e.role + ')');
      }
    }
    return result;
  }
  const old = visits(before);
  const next = visits(after);
  const lines: string[] = [];
  for (const [key, label] of old) if (!next.has(key)) lines.push('Remove ' + label);
  for (const [key, label] of next) {
    if (old.get(key) !== label) lines.push((old.has(key) ? 'Update ' : 'Add ') + label);
  }
  if (!lines.length) lines.push('No changes to visible shifts.');
  const { open, conflicts, overMax } = staffingSummary(after.schedule!);
  if (open || conflicts || overMax) {
    lines.unshift('Crew review · ' + open + ' open roles · ' + conflicts + ' conflicts · ' + overMax + ' over weekly limit');
  }
  return lines;
}

/** Review only the selected drafts against what will actually be published.
 * An unrelated private draft must never free a slot on the shared calendar. */
export function preparePublication(state: AppState, ids: string[]) {
  if (!can(state.access.level, 'editSchedule') || !ids.length) throw new Error('Select an editable schedule.');
  const selected = new Map<string, Project>();
  for (const id of new Set(ids)) {
    const project = state.projects.find(p => p.id === id);
    const draft = state.scheduleDrafts[id];
    if (!project || !draft?.edited.schedule) throw new Error('Schedule draft no longer available.');
    if ((project.inputs.status ?? 'active') !== 'active') throw new Error('Activate the project in Input before publishing.');
    selected.set(id, mergeScheduleDraft(draft.base, draft.edited, project));
  }
  const final = { ...state, projects: state.projects.map(p => selected.get(p.id) ?? p) };
  const changes: Project[] = [];
  const preview: { title: string; lines: string[] }[] = [];
  for (const before of state.projects) {
    const next = selected.get(before.id);
    if (!next) continue;
    const title = before.inputs.clientName || before.inputs.projectName || 'Untitled project';
    try {
      const ready = checkedEdit(final, before, next, state);
      changes.push(ready);
      preview.push({ title, lines: publishPreview(before, ready, state.shiftTimes) });
    } catch (error) {
      throw new Error(title + ' — ' + (error instanceof Error ? error.message : 'Unable to publish this schedule.'));
    }
  }
  return { changes, preview };
}

/** Saving Input still saves the project details and lock. No generated shifts
 * or draft edits are part of the published project until explicit release. */
export function stageGenerated(state: PlanningState, changes: Project[]) {
  const scheduleDrafts = { ...state.scheduleDrafts };
  const generated = new Map(changes.map(p => [p.id, p]));
  const projects = state.projects.map(project => {
    const edited = generated.get(project.id);
    if (!edited) return project;
    if (scheduleDrafts[project.id]) throw new Error('Publish or discard the current draft first.');
    const base = project.inputs === edited.inputs ? project
      : { ...project, inputs: edited.inputs, updatedAt: edited.updatedAt };
    scheduleDrafts[project.id] = { base, edited };
    return base;
  });
  return { projects, scheduleDrafts };
}
