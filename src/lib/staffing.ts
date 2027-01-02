import { availabilityForDate, availabilityLabel, coversShift } from './availability';
import { budgetOf } from './budgets';
import { getRoleQualifiers } from './data';
import { defaultStartFor, startTimeLookup } from './shiftStartTimes';
import type {
  PhaseId, Project, ProjectInputs, ScheduleDay, ScheduleEntry, ScheduleResult, ShiftTimeSettings,
  TeamMember,
} from '../types';

type Slot = ScheduleEntry['shift'];
type Job = Pick<ScheduleEntry, 'phaseId' | 'date' | 'role' | 'shift' | 'hours'>;
type Shift = Pick<ScheduleEntry, 'phaseId' | 'date' | 'shift' | 'hours'>;
export type StaffingTask = Job & Pick<ScheduleEntry, 'phaseName' | 'shiftId'> & {
  entryId?: string;
  assignedMember?: string | null;
  shiftFlexible: boolean;
};

const DEFAULT_TIMES: ShiftTimeSettings = { am: '09:00', pm: '13:00' };
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

// Use a calendar day number, not local clock milliseconds. DST and New Year
// must not split a Sunday–Saturday work week or change an entered duration.
interface Window {
  day: number;
  start: number;
  end: number;
  hours: number;
  week: number;
}
interface Reservation extends Window {
  memberId: string;
  local: boolean;
}
interface TimedBookings {
  reservations: Reservation[];
  times: ShiftTimeSettings;
}
type LegacyBookings = Record<string, Record<string, Slot>>;
export type ExternalBookings = TimedBookings | LegacyBookings;

function windowFor(date: string, time: string, hours: number): Window {
  const day = Date.parse(date + 'T00:00:00Z') / 86400000;
  const start = day * 1440 + minutes(time);
  const week = day - new Date(day * 86400000).getUTCDay();
  return { day, start, end: start + Math.round(60 * hours), hours, week };
}

function timing(inputs: Pick<ProjectInputs, 'shiftStartTimes'>, times: ShiftTimeSettings) {
  const start = startTimeLookup(inputs);
  return (job: Shift) => windowFor(job.date, start(job.phaseId, job.date) ?? defaultStartFor(job.shift, times), job.hours);
}

/** Read every other active plan, irrespective of creation order or locks. */
export function buildExternalBookings(projects: Project[], excludeProjectId: string, times = DEFAULT_TIMES): TimedBookings {
  const reservations: Reservation[] = [];
  for (const project of projects) {
    if (project.id === excludeProjectId || !project.schedule || (project.inputs.status ?? 'active') !== 'active') continue;
    const when = timing(project.inputs, times);
    for (const day of project.schedule.days) {
      for (const e of day.entries) {
        if (e.assignedMember) reservations.push({ ...when(e), memberId: e.assignedMember, local: false });
      }
    }
  }
  return { reservations, times };
}

export function asTimed(bookings: ExternalBookings): TimedBookings {
  if (Array.isArray(bookings.reservations)) return bookings as TimedBookings;
  const reservations: Reservation[] = [];
  for (const [memberId, dates] of Object.entries(bookings as LegacyBookings)) {
    for (const [date, shift] of Object.entries(dates)) {
      const start = shift === 'PM' ? minutes(DEFAULT_TIMES.pm) : 0;
      const end = shift === 'AM' ? minutes(DEFAULT_TIMES.pm) : 1440;
      const win = windowFor(date, '00:00', 0);
      reservations.push({ ...win, start: win.start + start, end: win.start + end, memberId, local: false });
    }
  }
  return { reservations, times: DEFAULT_TIMES };
}

function allows(slot: string, win: Window, times: ShiftTimeSettings): boolean {
  const boundary = win.day * 1440 + minutes(times.pm);
  return slot === 'Full Day' || (slot === 'AM' && win.end <= boundary) || (slot === 'PM' && win.start >= boundary);
}

export function approvedForRole(member: TeamMember, phaseId: string, role: ScheduleEntry['role']): boolean {
  const accepted = getRoleQualifiers(role);
  const qualified = (roles: TeamMember['phaseRoles'][PhaseId]) =>
    Array.isArray(roles) && roles.some((r) => r === role || accepted.includes(r));
  // Custom and unmatched imported visits have no phase template. Require role approval.
  return phaseId.startsWith('custom-') || phaseId.startsWith('import-') || phaseId === '__custom__'
    ? Object.values(member.phaseRoles).some(qualified)
    : qualified(member.phaseRoles[phaseId as PhaseId]);
}

type Context = Pick<ProjectInputs, 'shiftStartTimes'> & Partial<Pick<ProjectInputs, 'dateOverrides'>>;
function crewCalendar(inputs: Context, bookings: ExternalBookings) {
  const { reservations, times } = asTimed(bookings);
  const when = timing(inputs, times);
  const limits = new Map((inputs.dateOverrides ?? []).map((o) => [o.date, o.shift]));
  const shifts = new Map<string, Reservation[]>();
  const weekly = new Map<string, number>();
  const key = (id: string, week: number) => id + '/' + week;
  function reserve(row: Reservation) {
    const existing = shifts.get(row.memberId) ?? [];
    existing.push(row);
    shifts.set(row.memberId, existing);
    const k = key(row.memberId, row.week);
    weekly.set(k, (weekly.get(k) ?? 0) + row.hours);
  }
  reservations.forEach(reserve);

  function check(member: TeamMember, job: Job, win: Window, self?: Reservation): string | null {
    if (!approvedForRole(member, job.phaseId, job.role)) return 'not approved for this phase role';
    const client = limits.get(job.date);
    if (client && !allows(client, win, times)) return 'outside client availability';
    const available = availabilityForDate(member, job.date);
    if (available.slot === 'Time off') return 'on time off';
    const midnight = win.day * 1440;
    if (win.end > midnight + 1440) return 'shift extends past midnight';
    if (!coversShift(available, win.start - midnight, win.end - midnight, times.pm)) {
      return available.override ? 'outside temporary availability (' + availabilityLabel(available) + ')' : 'unavailable for the full shift';
    }
    for (const other of shifts.get(member.id) ?? []) {
      if (other === self) continue;
      // The existing one-shift-per-day rule applies within a project. On
      // different jobs adjacent appointments are allowed and overlaps are not.
      if (other.local && other.day === win.day) return 'already assigned on this project that day';
      if (win.start < other.end && other.start < win.end) return 'booked on an overlapping shift';
    }
    return null;
  }
  function overLimit(member: TeamMember, win: Window, additionalHours = 0) {
    const hours = (weekly.get(key(member.id, win.week)) ?? 0) + additionalHours;
    return member.maxHoursPerWeek > 0 && hours > member.maxHoursPerWeek + 1e-8;
  }
  function book(job: Shift, memberId: string) {
    const row = { ...when(job), memberId, local: true };
    reserve(row);
    return row;
  }
  function options(job: Job, members: TeamMember[]) {
    const win = when(job);
    return members.filter((m) => !check(m, job, win))
      .map((member) => ({ member, over: overLimit(member, win, win.hours) }))
      .sort((a, b) => Number(a.over) - Number(b.over) || Number(b.member.isPriority) - Number(a.member.isPriority));
  }
  return { book, check, options, overLimit, when };
}

/** Compare eligibility in the same clock window used to draw the shift. */
export function crewOptions(job: Job, members: TeamMember[], project: Project | undefined, bookings: ExternalBookings) {
  const calendar = crewCalendar(project?.inputs ?? {}, bookings);
  for (const day of project?.schedule?.days ?? []) {
    for (const entry of day.entries) {
      if (entry.assignedMember) calendar.book(entry, entry.assignedMember);
    }
  }
  return calendar.options(job, members);
}

type Candidate = { member: TeamMember; over: boolean };

/**
 * Match scarce roles before general roles and allow a previous pick to be
 * reassigned if that opens another slot. Try the entire crew under weekly
 * limits before accepting any flagged overtime.
 */
export function matchCrew(options: Candidate[][]): (Candidate | null)[] {
  const picks: (Candidate | null)[] = options.map(() => null);
  const owner = new Map<string, number>();
  const order = options.map((_, i) => i).sort((a, b) => options[a].length - options[b].length);
  function place(index: number, seen: Set<string>, allowOver: boolean): boolean {
    for (const reassign of [false, true]) {
      for (const candidate of options[index]) {
        const id = candidate.member.id;
        const current = owner.get(id);
        if (seen.has(id) || (!allowOver && candidate.over) || (current != null) !== reassign) continue;
        seen.add(id);
        if (current != null && !place(current, seen, allowOver)) continue;
        owner.set(id, index);
        picks[index] = candidate;
        return true;
      }
    }
    return false;
  }
  for (const allowOver of [false, true]) {
    for (const index of order) if (!picks[index]) place(index, new Set(), allowOver);
  }
  return picks;
}

export function assignShifts(
  tasks: StaffingTask[], inputs: ProjectInputs, members: TeamMember[], bookings: ExternalBookings,
  nextId: () => string
) {
  const calendar = crewCalendar(inputs, bookings);
  const byShift = new Map<string, StaffingTask[]>();
  const locked = new Map<string, string>();
  const entries: ScheduleEntry[] = [];
  for (const t of tasks) {
    const id = t.shiftId ?? t.date + '/' + t.phaseId;
    const list = byShift.get(id) ?? [];
    list.push(t);
    byShift.set(id, list);
    // Explicit assignments take precedence over an automatic choice on the
    // same date, even if the hand-added shift appears later in the list.
    if (t.assignedMember) calendar.book(t, t.assignedMember);
  }

  for (const group of byShift.values()) {
    const first = group[0];
    const allowed = [first.shift];
    const fixedTime = inputs.shiftStartTimes?.some((t) => t.date === first.date && t.phaseId === first.phaseId);
    const fixedDay = inputs.dateOverrides?.some((o) => o.date === first.date);
    if (group.every((t) => t.shiftFlexible && t.assignedMember === undefined) &&
        !fixedTime && !fixedDay && first.shift !== 'Full Day') {
      allowed.push(first.shift === 'AM' ? 'PM' : 'AM');
    }
    // Select a window once for the whole crew. The client's preferred time
    // wins ties. Never assemble one visit from an AM and a PM appointment.
    const [best] = allowed.map((shift) => {
      const choices = group.map((task) => {
        if (task.assignedMember !== undefined) return [];
        const id = locked.get(task.role);
        return calendar.options({ ...task, shift }, id ? members.filter((m) => m.id === id) : members);
      });
      const crew = matchCrew(choices);
      return { shift, crew, open: crew.filter((p) => !p).length, over: crew.filter((p) => p?.over).length };
    }).sort((a, b) => a.open - b.open || a.over - b.over);

    group.forEach((task, i) => {
      const member = task.assignedMember === undefined ? best.crew[i]?.member : members.find((m) => m.id === task.assignedMember);
      const id = member?.id ?? null;
      const entry: ScheduleEntry = {
        id: task.entryId ?? nextId(), shiftId: task.shiftId, phaseId: task.phaseId, phaseName: task.phaseName,
        date: task.date, role: task.role, hours: task.hours, shift: best.shift,
        assignedMember: id, assignedMemberName: member?.name ?? null,
        status: id ? 'assigned' : 'needs-assignment', warnings: [],
      };
      if (id) {
        if (task.assignedMember === undefined) calendar.book(entry, id);
        if ((task.role === 'PM' || task.role === 'Assist PM') && !locked.has(task.role)) locked.set(task.role, id);
      } else if (task.assignedMember) {
        entry.warnings.push('Previously selected team member is no longer on the roster');
      } else if (task.assignedMember === undefined) {
        const fixed = locked.get(task.role);
        const qualified = members.filter((m) => (!fixed || fixed === m.id) && approvedForRole(m, task.phaseId, task.role));
        const reasons = qualified.map((m) => calendar.check(m, entry, calendar.when(entry)) ?? 'already needed for another role');
        entry.warnings.push(reasons.length ? 'Open role · ' + [...new Set(reasons)].join(', ') : 'No approved team member for this role');
      }
      entries.push(entry);
    });
  }
  return { entries, lockedPM: locked.get('PM') ?? null, lockedAssistPM: locked.get('Assist PM') ?? null };
}

export function staffingSummary(schedule: ScheduleResult) {
  const entries = schedule.days.flatMap((d) => d.entries);
  return {
    open: entries.filter((e) => !e.assignedMember).length,
    conflicts: entries.filter((e) => e.status === 'conflict').length,
    overMax: entries.filter((e) => e.status === 'over-max').length,
  };
}

export function scheduleTotals(
  days: ScheduleDay[], members: TeamMember[], budgetedManHours: number, bookings: ExternalBookings = {}
) {
  const calendar = crewCalendar({}, bookings);
  const assignments = new Map<string, Reservation[]>();
  let totalScheduledHours = 0;
  for (const day of days) {
    for (const e of day.entries) {
      totalScheduledHours += e.hours;
      if (!e.assignedMember) continue;
      const rows = assignments.get(e.assignedMember) ?? [];
      rows.push(calendar.book(e, e.assignedMember));
      assignments.set(e.assignedMember, rows);
    }
  }
  const percentScheduled = budgetedManHours > 0 ? 100 * totalScheduledHours / budgetedManHours : 0;
  const status: ScheduleResult['status'] = budgetedManHours <= 0 ? 'NO BUDGET SET'
    : percentScheduled > 120 ? 'OVER BUDGET' : percentScheduled < 85 ? 'UNDER SCHEDULED' : 'ON TRACK';
  const teamHours = members.filter((m) => assignments.has(m.id)).map((m) => {
    const rows = assignments.get(m.id)!;
    return {
      memberId: m.id, memberName: m.name,
      scheduledHours: rows.reduce((sum, r) => sum + r.hours, 0),
      maxHours: m.maxHoursPerWeek,
      isOverMax: rows.some((row) => calendar.overLimit(m, row)),
    };
  });
  return { totalScheduledHours, remainingHours: budgetedManHours - totalScheduledHours, percentScheduled, status, teamHours };
}

/** Validate the final roster in both directions. Do not silently replace a hand pick. */
export function reviewedDays(
  days: ScheduleDay[], inputs: ProjectInputs, members: TeamMember[], bookings: ExternalBookings = {}
): ScheduleDay[] {
  const calendar = crewCalendar(inputs, bookings);
  const byId = new Map(members.map((m) => [m.id, m]));
  const rows = new Map<ScheduleEntry, Reservation>();
  for (const day of days) {
    for (const e of day.entries) if (e.assignedMember) rows.set(e, calendar.book(e, e.assignedMember));
  }
  return days.map((day) => ({
    ...day,
    entries: day.entries.map((e): ScheduleEntry => {
      if (!e.assignedMember) {
        let warnings = e.warnings?.length ? e.warnings : ['Open role'];
        if (warnings[0].startsWith('Open role ·')) {
          const candidates = members.filter(m => approvedForRole(m, e.phaseId, e.role));
          const issues = candidates.map(m => calendar.check(m, e, calendar.when(e)));
          warnings = issues.length && issues.every(Boolean)
            ? ['Open role · ' + [...new Set(issues)].join(', ')] : ['Open role'];
        }
        return { ...e, status: 'needs-assignment', warnings };
      }
      const row = rows.get(e)!;
      const member = byId.get(e.assignedMember);
      if (!member) return { ...e, status: 'conflict', warnings: ['Team member is no longer on the roster'] };
      const issue = calendar.check(member, e, row, row);
      const warnings = issue ? [member.name + ' · ' + issue] : [];
      const over = calendar.overLimit(member, row);
      if (over) warnings.push(member.name + ' exceeds the weekly limit of ' + member.maxHoursPerWeek + ' hours');
      return { ...e, assignedMemberName: member.name, status: issue ? 'conflict' : over ? 'over-max' : 'assigned', warnings };
    }),
  }));
}

export function reviewStaffing(project: Project, members: TeamMember[], bookings: ExternalBookings = {}): Project {
  if (!project.schedule) return project;
  const days = reviewedDays(project.schedule.days, project.inputs, members, bookings);
  return {
    ...project,
    schedule: { ...project.schedule, days, ...scheduleTotals(days, members, budgetOf(project.inputs), bookings) },
  };
}
