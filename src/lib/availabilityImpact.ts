import type { AppState, TeamMember } from '../types';
import { availabilityForDate, coversShift } from './availability';
import { defaultStartFor, startTimeLookup } from './shiftStartTimes';
import { shiftTimeRange } from './dateUtils';

// Preview only newly affected bookings. Editing the roster must not republish schedules.
export function newlyUnavailable(
  { projects, scheduleDrafts, shiftTimes }: Pick<AppState,'projects'|'scheduleDrafts'|'shiftTimes'>,
  member: TeamMember, next: TeamMember, today: string,
) {
  const conflicts: { date:string; project:string; time:string; draft:boolean }[] = [];
  for (const project of projects) {
    if ((project.inputs.status ?? 'active') !== 'active') continue;
    for (const plan of [project, scheduleDrafts[project.id]?.edited]) {
      if (!plan?.schedule) continue;
      const startOf = startTimeLookup(plan.inputs);
      for (const day of plan.schedule.days) {
        if (day.date < today) continue;
        for (const shift of day.entries) {
          if (shift.assignedMember !== member.id) continue;
          const startTime = startOf(shift.phaseId, shift.date) ?? defaultStartFor(shift.shift, shiftTimes);
          const [hour, minute] = startTime.split(':').map(Number);
          const start = 60 * hour + minute;
          const end = start + Math.round(60 * shift.hours);
          const fits = (person: TeamMember) => coversShift(availabilityForDate(person, shift.date), start, end, shiftTimes.pm);
          if (fits(member) && !fits(next)) conflicts.push({
            date: shift.date, project: project.inputs.clientName || project.inputs.projectName || 'Untitled project',
            time: shiftTimeRange(shift.shift, shift.hours, shiftTimes, startTime), draft: plan !== project,
          });
        }
      }
    }
  }
  return conflicts.sort((a,b) => a.date.localeCompare(b.date));
}
