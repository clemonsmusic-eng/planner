import { addDays, startOfWeek } from 'date-fns';
import type { AppState, ScheduleEntry } from '../types';
import { parseDate, shiftTimeRange, toISODate } from './dateUtils';
import { availabilityForDate, availabilityLabel } from './availability';
import { defaultStartFor, startTimeLookup } from './shiftStartTimes';
import { buildExternalBookings, reviewedDays } from './staffing';
import { workingScheduleState } from './scheduleTransactions';
import { can } from './access';

export type WeeklyAssignment = ScheduleEntry & {
  projectId: string;
  projectName: string;
  draft: boolean;
  start: string;
  time: string;
};
export type DayAvailability = ReturnType<typeof availabilityForDate>['slot'];
export type WeeklyPerson = ReturnType<typeof weeklyStaffing>['people'][number];

export function weekDates(weekOf: string) {
  const sunday = startOfWeek(parseDate(weekOf), { weekStartsOn: 0 });
  return Array.from({ length: 7 }, (_, i) => toISODate(addDays(sunday, i)));
}

/** Plan hours per employee. Open roles have hours of their own and never count toward overtime. */
export function weeklyStaffing(state: AppState, weekOf: string, preview = false) {
  const { teamMembers, shiftTimes } = state;
  const scheduleDrafts = can(state.access.level, 'editSchedule') ? state.scheduleDrafts : {};
  const { projects } = preview ? workingScheduleState(state) : state;
  const dates = weekDates(weekOf);
  const active = projects.filter(p => (p.inputs.status ?? 'active') === 'active');
  const drafts = active.filter(p => scheduleDrafts[p.id]);
  // Replace the published version before filtering the week, even when a draft
  // moves the last shift off this week. Project lifecycle drafts stay excluded.
  const week = active.flatMap(p => {
    if (!p.schedule) return [];
    const days = p.schedule.days.filter(d => dates.includes(d.date));
    return days.length ? [{ ...p, schedule: { ...p.schedule, days } }] : [];
  });

  // Re-evaluate conflicts using the current team, real start times, and all
  // other active bookings. Stored status flags can predate a roster change.
  const assignments: WeeklyAssignment[] = [];
  for (const project of week) {
    const bookings = buildExternalBookings(week, project.id, shiftTimes);
    const days = reviewedDays(project.schedule.days, project.inputs, teamMembers, bookings);
    const startOf = startTimeLookup(project.inputs);
    const projectName = project.inputs.clientName || project.inputs.projectName || 'Untitled project';
    for (const { entries } of days) {
      for (const entry of entries) {
        const start = startOf(entry.phaseId, entry.date) ?? defaultStartFor(entry.shift, shiftTimes);
        assignments.push({
          ...entry, projectId: project.id, projectName, start,
          draft: preview && !!scheduleDrafts[project.id],
          time: shiftTimeRange(entry.shift, entry.hours, shiftTimes, start),
        });
      }
    }
  }
  assignments.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) ||
    a.projectName.localeCompare(b.projectName));
  const issues = assignments.filter(a => !a.assignedMember || a.status === 'conflict');
  const open = issues.filter(a => !a.assignedMember);
  const people = teamMembers.map(member => {
    const shifts = assignments.filter(a => a.assignedMember === member.id);
    const hours = shifts.reduce((sum, a) => sum + a.hours, 0);
    const days = dates.map(date => {
      const effective = availabilityForDate(member, date);
      return {
        date, availability: effective.slot, availabilityText: availabilityLabel(effective),
        temporary: !!effective.override, shifts: shifts.filter(a => a.date === date),
      };
    });
    return {
      member, hours, days,
      overMax: member.maxHoursPerWeek > 0 && hours > member.maxHoursPerWeek + 1e-8,
      belowMin: member.minHoursPerWeek > 0 && hours < member.minHoursPerWeek - 1e-8,
      overtime: Math.max(0, hours - 40),
    };
  }).sort((a, b) => a.member.name.localeCompare(b.member.name));
  return {
    dates, people, issues, drafts, projectCount: week.length,
    reviewIds: drafts.filter(p => !p.inputs.scheduleLocked).map(p => p.id),
    openCount: open.length, conflictCount: issues.length - open.length,
    openHours: open.reduce((sum, a) => sum + a.hours, 0),
    scheduledHours: people.reduce((sum, p) => sum + p.hours, 0),
    overtimeHours: people.reduce((sum, p) => sum + p.overtime, 0),
  };
}
