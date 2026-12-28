import { deriveSuggestedDates } from './scheduling';
import { reviewStaffing, scheduleTotals, type ExternalBookings } from './staffing';
import { formatDateLabel } from './dateUtils';
import type {
  ProjectInputs,
  ManualShift,
  Project,
  RoleType,
  ScheduleDay,
  ScheduleEntry,
  ScheduleResult,
  TeamMember,
} from '../types';

/**
 * Edits to a generated schedule, as pure functions on a project.
 *
 * These used to live inside the reducer, which meant an edit could only ever be
 * applied to committed state. The Schedule tab now works on a draft and commits
 * on Save, so the same transforms have to run against something that isn't in
 * the store yet — and the reducer still needs them for the Calendar tab, where
 * a drag applies straight away. One implementation, two callers.
 */

export type ScheduleEdit =
  | { kind: 'assignMember'; entryId: string; memberId: string | null; memberName: string | null }
  | { kind: 'addRole'; date: string; phaseId: string; role: RoleType }
  | { kind: 'removeRole'; entryId: string }
  | { kind: 'addShift'; shift: ManualShift }
  | { kind: 'removeShift'; date: string; phaseId: string }
  | { kind: 'setHours'; date: string; phaseId: string; hours: number }
  | { kind: 'setNote'; date: string; phaseId: string; note: string }
  /** Re-date a shift, or the whole day when phaseId is omitted. Nothing else changes. */
  | { kind: 'moveShift'; fromDate: string; toDate: string; phaseId?: string }
  /** Copy a shift, or the whole day when phaseId is omitted, onto another date. */
  | { kind: 'duplicateShift'; fromDate: string; toDate: string; phaseId?: string }
  /** Move a shift between the AM, PM and Full Day slots. */
  | { kind: 'setShiftType'; date: string; phaseId: string; shift: 'AM' | 'PM' | 'Full Day' }
  /** Set the clock time a shift starts, or clear it back to the Settings default. */
  | { kind: 'setStartTime'; date: string; phaseId: string; time: string | null };

/**
 * Totals, per-member hours and the plan's milestone dates are produced by
 * generateSchedule, so any hand edit leaves them stale — and the Plan tab reads
 * the totals while the Checklist dates itself from the milestones. Recompute all
 * three from the entries so every tab agrees with the schedule as it now stands.
 */
export function withRecomputedTotals(
  schedule: ScheduleResult,
  days: ScheduleDay[],
  teamMembers: TeamMember[],
  budgetedManHours: number,
  bookings?: ExternalBookings
): ScheduleResult {
  return {
    ...schedule,
    days,
    suggestedDates: deriveSuggestedDates(days, schedule.suggestedDates),
    ...scheduleTotals(days, teamMembers, budgetedManHours, bookings),
  };
}

/**
 * Drop a set of entries onto a date, adding the day if the plan didn't cover
 * it, and clearing out any day the move emptied. Days stay in date order.
 */
function placeEntries(days: ScheduleDay[], date: string, entries: ScheduleEntry[]): ScheduleDay[] {
  const landed = days.some((d) => d.date === date)
    ? days.map((d) => (d.date === date ? { ...d, entries: [...d.entries, ...entries] } : d))
    : [...days, { date, label: formatDateLabel(date), entries }];
  return landed.filter((d) => d.entries.length > 0).sort((a, b) => a.date.localeCompare(b.date));
}

/** The phases a move or copy acts on: one shift, or every shift that day. */
function phasesOn(day: ScheduleDay | undefined, phaseId: string | undefined): string[] {
  if (!day) return [];
  const ids = [...new Set(day.entries.map((e) => e.phaseId))];
  return phaseId === undefined ? ids : ids.filter((id) => id === phaseId);
}

type ShiftKey = Pick<ScheduleEntry, 'date' | 'phaseId'>;

function at({ date, phaseId }: ShiftKey) {
  return (row: ShiftKey) => row.date === date && row.phaseId === phaseId;
}

function originalMove(inputs: ProjectInputs, key: ShiftKey) {
  return inputs.phaseDateMoves?.find((move) => move.phaseId === key.phaseId && move.newDate === key.date);
}

/** Derive an identity for older projects on their first edit. */
function identity(inputs: ProjectInputs, entry: ScheduleEntry) {
  if (entry.shiftId) return entry.shiftId;
  const added = inputs.addedShifts?.find(at(entry));
  if (added) return added.shiftId ?? `manual:${entry.phaseId}:${entry.date}`;
  return `generated:${entry.phaseId}:${originalMove(inputs, entry)?.originalDate ?? entry.date}`;
}

function asManual(entries: ScheduleEntry[]): ManualShift {
  const { date, phaseId, phaseName, shift, hours, shiftId } = entries[0];
  return {
    date, phaseId, phaseName, shift, hours, shiftId,
    roles: entries.map((e) => e.role),
    assigned: entries.map((e) => e.assignedMember),
    entryIds: entries.map((e) => e.id),
  };
}

/** Generated shifts retain just the explicitly edited fields. Manual shifts own every field. */
function remember(inputs: ProjectInputs, crew: ScheduleEntry[], field: 'crew' | 'shift' | 'hours'): ProjectInputs {
  const first = crew[0];
  const matches = at(first);
  if (inputs.addedShifts?.some(matches)) {
    return { ...inputs, addedShifts: inputs.addedShifts.map((row) => matches(row) ? asManual(crew) : row) };
  }
  const { date, phaseId, shift, hours, roles, assigned, entryIds } = asManual(crew);
  const shiftId = identity(inputs, first);
  const edits = inputs.shiftEdits ?? [];
  const update = field === 'crew' ? { roles, assigned, entryIds } : field === 'hours' ? { hours } : { shift };
  return {
    ...inputs,
    shiftEdits: [
      ...edits.filter((e) => !matches(e)),
      { ...edits.find(matches), date, phaseId, shiftId, ...update },
    ],
  };
}

function validDate(date: string): boolean {
  const parsed = new Date(date);
  return /^\d{4}-\d\d-\d\d$/.test(date) && !isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(date);
}

export const validTime = (value: string | null) =>
  value === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const validHours = (hours: number) => Number.isFinite(hours) && hours > 0 && hours <= 24;

/** Used by the UI for feedback and by the edit itself to enforce all-or-nothing moves. */
export function scheduleEditIssue(project: Project, edit: ScheduleEdit): string | null {
  const { schedule, inputs } = project;
  if (inputs.scheduleLocked) return 'Unlock the schedule before making changes.';
  if (!schedule) return 'This project has no schedule.';
  const stale = 'The shift has changed. Reopen it to review the latest version.';
  const invalidDate = 'Enter a valid shift date.';
  const invalidHours = 'Hours must be greater than zero and no more than 24.';
  const occupied = 'That date already has this phase. Choose another date. No shifts were changed.';
  const entries = (date: string) => schedule.days.find((d) => d.date === date)?.entries ?? [];

  if (edit.kind === 'moveShift' || edit.kind === 'duplicateShift') {
    if (!validDate(edit.toDate)) return invalidDate;
    const phases = phasesOn(schedule.days.find((d) => d.date === edit.fromDate), edit.phaseId);
    if (!phases.length) return stale;
    if (edit.kind === 'moveShift' && edit.fromDate === edit.toDate) return null;
    return entries(edit.toDate).some((e) => phases.includes(e.phaseId)) ? occupied : null;
  }
  if (edit.kind === 'addShift') {
    const s = edit.shift;
    if (!validDate(s.date)) return invalidDate;
    if (!validHours(s.hours)) return invalidHours;
    if (!s.roles.length) return 'Add at least one role.';
    return entries(s.date).some(at(s)) ? occupied : null;
  }
  if (edit.kind === 'assignMember' || edit.kind === 'removeRole') {
    const targets = schedule.days.flatMap((d) => d.entries.filter((e) => e.id === edit.entryId));
    if (targets.length !== 1) return stale;
    if (edit.kind === 'removeRole' && entries(targets[0].date).filter(at(targets[0])).length < 2) {
      return 'Remove the shift to delete the last role.';
    }
    return null;
  }
  if (!entries(edit.date).some(at(edit))) return stale;
  if (edit.kind === 'setHours' && !validHours(edit.hours)) return invalidHours;
  if (edit.kind === 'setStartTime' && !validTime(edit.time)) return 'Enter a valid start time.';
  return null;
}

/** Moves and copies take all shift metadata along, replacing any obsolete destination fields. */
function transfer<T extends ShiftKey>(rows: T[] = [], phases: string[], from: string, to: string, copy: boolean) {
  const selected = (row: T) => phases.includes(row.phaseId);
  return [
    ...rows.filter((row) => !selected(row) || (row.date !== to && (copy || row.date !== from))),
    ...rows.filter((row) => selected(row) && row.date === from).map((row) => ({ ...row, date: to })),
  ];
}

export function applyScheduleEdit(
  project: Project,
  edit: ScheduleEdit,
  teamMembers: TeamMember[],
  bookings?: ExternalBookings
): Project {
  const { schedule, inputs } = project;
  if (!schedule || scheduleEditIssue(project, edit)) return project;

  function rebuild(days: ScheduleDay[], nextInputs: ProjectInputs): Project {
    const suggestedDates = deriveSuggestedDates(days, schedule!.suggestedDates);
    return reviewStaffing({
      ...project, inputs: nextInputs, updatedAt: new Date().toISOString(),
      schedule: { ...schedule!, days, suggestedDates },
    }, teamMembers, bookings);
  }

  switch (edit.kind) {
    case 'assignMember':
    case 'addRole':
    case 'removeRole':
    case 'setHours':
    case 'setShiftType': {
      const target = 'entryId' in edit
        ? schedule.days.flatMap((d) => d.entries).find((e) => e.id === edit.entryId)!
        : edit;
      const matches = at(target);
      const day = schedule.days.find((d) => d.date === target.date)!;
      const original = day.entries.filter(matches);
      const shiftId = identity(inputs, original[0]);
      let crew = original.map((e) => ({ ...e, shiftId }));
      switch (edit.kind) {
        case 'assignMember': {
          if (crew.some((e) => e.id === edit.entryId && e.assignedMember === edit.memberId)) return project;
          crew = crew.map((e) => e.id !== edit.entryId ? e : {
            ...e,
            assignedMember: edit.memberId, assignedMemberName: edit.memberName,
            status: edit.memberId ? 'assigned' : 'needs-assignment', warnings: [],
          });
          break;
        }
        case 'addRole':
          crew.push({
            ...crew[0], role: edit.role, id: crypto.randomUUID(),
            assignedMember: null, assignedMemberName: null, status: 'needs-assignment', warnings: [],
          });
          break;
        case 'removeRole':
          crew = crew.filter((e) => e.id !== edit.entryId);
          break;
        case 'setHours':
          if (crew.every((e) => e.hours === edit.hours)) return project;
          crew = crew.map((e) => ({ ...e, hours: edit.hours }));
          break;
        case 'setShiftType':
          if (crew.every((e) => e.shift === edit.shift)) return project;
          crew = crew.map((e) => ({ ...e, shift: edit.shift }));
          break;
      }
      const entries = day.entries.flatMap((e) => e === original[0] ? crew : matches(e) ? [] : [e]);
      const days = schedule.days.map((d) => d === day ? { ...d, entries } : d);
      const field = edit.kind === 'setHours' ? 'hours' : edit.kind === 'setShiftType' ? 'shift' : 'crew';
      return rebuild(days, remember(inputs, crew, field));
    }

    case 'addShift': {
      const { date, phaseId, phaseName, shift, hours, roles, assigned } = edit.shift;
      const shiftId = crypto.randomUUID();
      const entries = roles.map((role, i): ScheduleEntry => {
        const member = teamMembers.find((m) => m.id === assigned?.[i]);
        return {
          id: crypto.randomUUID(), shiftId, date, phaseName, phaseId, role, shift, hours,
          assignedMember: member?.id ?? null, assignedMemberName: member?.name ?? null,
          status: member ? 'assigned' : 'needs-assignment', warnings: [],
        };
      });
      return rebuild(placeEntries(schedule.days, date, entries), {
        ...inputs, addedShifts: [...(inputs.addedShifts ?? []), asManual(entries)],
      });
    }

    case 'removeShift': {
      const matches = at(edit);
      const first = schedule.days.find((d) => d.date === edit.date)!.entries.find(matches)!;
      const days = schedule.days
        .map((day) => day.date === edit.date ? { ...day, entries: day.entries.filter((e) => !matches(e)) } : day)
        .filter((day) => day.entries.length > 0);
      const added = inputs.addedShifts?.some(matches);
      const move = originalMove(inputs, first);
      const removedShifts = [...(inputs.removedShifts ?? [])];
      if (!added) {
        removedShifts.push({ phaseId: edit.phaseId, date: move?.originalDate ?? edit.date, shiftId: identity(inputs, first) });
      }
      return rebuild(days, {
        ...inputs, removedShifts,
        phaseDateMoves: inputs.phaseDateMoves?.filter((m) => added || m !== move),
        addedShifts: inputs.addedShifts?.filter((s) => !matches(s)),
        shiftEdits: inputs.shiftEdits?.filter((s) => !matches(s)),
        shiftNotes: inputs.shiftNotes?.filter((s) => !matches(s)),
        shiftStartTimes: inputs.shiftStartTimes?.filter((s) => !matches(s)),
      });
    }

    case 'setNote': {
      const matches = at(edit);
      const notes = inputs.shiftNotes ?? [];
      const note = edit.note.trim();
      if ((notes.find(matches)?.note ?? '') === note) return project;
      const shiftNotes = notes.filter((n) => !matches(n));
      if (note) shiftNotes.push({ phaseId: edit.phaseId, date: edit.date, note });
      return { ...project, inputs: { ...inputs, shiftNotes }, updatedAt: new Date().toISOString() };
    }

    case 'setStartTime': {
      const matches = at(edit);
      const times = inputs.shiftStartTimes ?? [];
      if ((times.find(matches)?.time ?? null) === edit.time) return project;
      const shiftStartTimes = times.filter((t) => !matches(t));
      if (edit.time) shiftStartTimes.push({ phaseId: edit.phaseId, date: edit.date, time: edit.time });
      return rebuild(schedule.days, { ...inputs, shiftStartTimes });
    }

    case 'moveShift':
    case 'duplicateShift': {
      const copy = edit.kind === 'duplicateShift';
      const { fromDate, toDate, phaseId } = edit;
      if (fromDate === toDate) return project;
      const source = schedule.days.find((d) => d.date === fromDate)!;
      const phases = phasesOn(source, phaseId);
      let addedShifts = [...(inputs.addedShifts ?? [])];
      let phaseDateMoves = [...(inputs.phaseDateMoves ?? [])];
      const carried = phases.flatMap((phase) => {
        const original = source.entries.filter((e) => e.phaseId === phase);
        const shiftId = copy ? crypto.randomUUID() : identity(inputs, original[0]);
        const entries = original.map((e) => ({
          ...e, shiftId, date: toDate, id: copy ? crypto.randomUUID() : e.id,
          // A duplicated vacancy becomes a deliberately open role.
          warnings: copy ? [] : e.warnings,
        }));
        const matches = at(original[0]);
        if (copy || addedShifts.some(matches)) {
          if (!copy) addedShifts = addedShifts.filter((s) => !matches(s));
          addedShifts.push(asManual(entries));
        } else {
          const previous = originalMove(inputs, original[0]);
          const originalDate = previous?.originalDate ?? fromDate;
          phaseDateMoves = phaseDateMoves.filter((m) => m !== previous);
          if (originalDate !== toDate) phaseDateMoves.push({
            id: previous?.id ?? crypto.randomUUID(), phaseId: phase, originalDate, newDate: toDate,
          });
        }
        return entries;
      });
      const days = copy ? schedule.days : schedule.days.map((day) => day === source
        ? { ...day, entries: day.entries.filter((e) => !phases.includes(e.phaseId)) } : day);
      return rebuild(placeEntries(days, toDate, carried), {
        ...inputs, addedShifts, phaseDateMoves,
        shiftEdits: copy ? inputs.shiftEdits : transfer(inputs.shiftEdits, phases, fromDate, toDate, false),
        shiftNotes: transfer(inputs.shiftNotes, phases, fromDate, toDate, copy),
        shiftStartTimes: transfer(inputs.shiftStartTimes, phases, fromDate, toDate, copy),
      });
    }
  }
}
