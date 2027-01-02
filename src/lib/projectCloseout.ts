import { parseISO } from 'date-fns';
import type { AppState, Project } from '../types';
import { buildAutomations } from './automations';
import { buildChecklistView } from './checklist';
import { validDate } from './crmRelationships';
import { projectHours } from './projectHoursReport';
import { equal } from './sameStoredValue';

export function closeoutDetails(state: AppState, project: Project, today: string) {
  const hours = projectHours(project, new Map(state.teamMembers.map(m => [m.id, m.name])));
  const checklist = buildChecklistView(project, state.checklistTemplate, parseISO(today));
  const open = checklist.sections.flatMap(s => s.items).filter(i => !i.done);
  const issues = open.filter(i => i.isCustom && i.group === 'Move day issues');
  const later = [
    ...(project.inputs.contractors ?? []).map(c => ({ name:c.company || c.service, date:c.date })),
    ...(project.inputs.extraStops ?? []).map(s => ({ name:s.name, date:s.date })),
  ].filter((v): v is { name:string; date:string } => !!v.date && validDate(v.date) && v.date >= today);
  return { hours, open, issues, later };
}

/** Archive only the reviewed snapshot. Template edits, sync, schedule changes
 * and drafts can all change what is eligible between opening and submitting. */
export function finishReviewedProject(state: AppState, original: Project, today: string, date: string) {
  const latest = state.projects.find(p => p.id === original.id);
  if (!latest || state.access.level !== 'admin' || state.scheduleDrafts[original.id] ||
      !equal(latest, original) || !validDate(date) || date >= today) return;
  const eligible = buildAutomations(state, today).some(task => task.closeout &&
    task.status === 'open' && task.projectId === latest.id && task.eventDate === date);
  if (!eligible) return;
  return { ...latest, updatedAt: new Date().toISOString(),
    inputs: { ...latest.inputs, status:'archived' as const, completedMoveDate:date } };
}
