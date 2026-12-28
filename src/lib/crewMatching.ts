import { buildExternalBookings, crewOptions, matchCrew } from './staffing';
import type { Project, RoleType, ScheduleEntry, ShiftTimeSettings, TeamMember } from '../types';

export interface AutoAssignInput {
  roles: RoleType[];
  phaseId: string;
  date: string;
  shift: ScheduleEntry['shift'];
  hours?: number;
  teamMembers: TeamMember[];
  projects: Project[];
  projectId?: string;
  shiftTimes?: ShiftTimeSettings;
}

/** The Add Shift picker and auto-assign use the same roster as the generator. */
export function autoAssignCrew({
  roles, phaseId, date, shift, hours = 4, teamMembers, projects, projectId, shiftTimes,
}: AutoAssignInput) {
  const project = projects.find((p) => p.id === projectId);
  const reservations = buildExternalBookings(projects, projectId ?? '', shiftTimes);
  const choices = roles.map((role) =>
    date && hours > 0
      ? crewOptions({ phaseId, date, shift, hours, role }, teamMembers, project, reservations)
      : []
  );
  const assigned = matchCrew(choices).map((pick) => pick?.member ?? null);
  return { assigned, unfilled: roles.filter((_, i) => !assigned[i]), choices };
}
