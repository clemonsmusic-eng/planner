import { addDays, format, isValid, parseISO } from 'date-fns';
import type { CrmActivity, CrmContact, CrmRelationship, Project } from '../types';
import { matchKeys } from './contactsIo';
import { isCommunity, projectCommunity } from './communities';
import { projectContactLinks } from './contacts';
import { toISODate } from './dateUtils';
import { completedMoves, sortMoves, type CompletedClient } from './completedProjects';

export const stages = ['New', 'Contacted', 'In discussion', 'Active', 'Inactive', 'Do not contact'];
export const activityKinds: CrmActivity['kind'][] = ['Call', 'Email', 'Visit', 'Meeting', 'Note'];

export function createRelationship(id: string): CrmRelationship {
  return { id, status: '', followUpDate: '', followUpNote: '', activities: [], updatedAt: '' };
}

export function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && isValid(parseISO(date));
}

export function dayLabel(date: string) {
  return validDate(date) ? format(parseISO(date), 'MMM d, yyyy') : '—';
}

export function lastInteraction(row?: CrmRelationship) {
  return (row?.activities ?? []).reduce((last, a) =>
    a.kind !== 'Note' && validDate(a.date) && a.date > last ? a.date : last, '');
}

export function completeFollowUp(row: CrmRelationship, today: string): CrmRelationship {
  if (!row.followUpDate) return row;
  const note = ['Completed follow-up due ' + dayLabel(row.followUpDate), row.followUpNote].filter(Boolean).join(' · ');
  const entry: CrmActivity = { id: crypto.randomUUID(), date: today, kind: 'Note', note, completedFollowUp: true };
  return { ...row, followUpDate: '', followUpNote: '', activities: [entry, ...row.activities] };
}

export function followUpTiming(date: string, today: string) {
  if (!validDate(date)) return '';
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return date <= toISODate(addDays(parseISO(today), 7)) ? 'soon' : 'later';
}

/** Shared office lines can belong to many people. Flag the match, never assume identity. */
export function possibleMatches(draft: CrmContact, contacts: CrmContact[]) {
  const keys = new Set(matchKeys(draft).map(([field, value]) => field + ':' + value));
  return contacts.flatMap(contact => {
    if (contact.id === draft.id) return [];
    const match = matchKeys(contact).find(([field, value]) => keys.has(field + ':' + value));
    return match ? [{ contact, field: match[0] }] : [];
  });
}

export interface ContactMetrics {
  followUpDate: string;
  lastInteraction: string;
  relationship: string;
  duplicate: boolean;
}

export function contactMetrics(contacts: CrmContact[], relationships: CrmRelationship[]) {
  const rows = new Map(relationships.map(row => [row.id, row]));
  const data = new Map<string, ContactMetrics>();
  const seen = new Map<string, ContactMetrics>();
  for (const contact of contacts) {
    const row = rows.get(contact.id);
    const metrics = {
      relationship: row?.status ?? '',
      followUpDate: row?.status === 'Do not contact' ? '' : row?.followUpDate ?? '',
      lastInteraction: lastInteraction(row), duplicate: false,
    };
    for (const [field, value] of matchKeys(contact)) {
      const key = field + ':' + value;
      const previous = seen.get(key);
      if (previous && previous !== metrics) previous.duplicate = metrics.duplicate = true;
      else seen.set(key, metrics);
    }
    data.set(contact.id, metrics);
  }
  return data;
}

export function relatedProjects(contact: CrmContact, projects: Project[], crm: CrmContact[] = [contact]) {
  return projects.filter(p => projectContactLinks(p.inputs).some(row => row.crmId === contact.id) ||
    (isCommunity(contact) && projectCommunity(p.inputs, crm)?.id === contact.id));
}

/** Show the project-specific assignment, which can differ from a person's usual job. */
function contractorRoles(project: Project, crmId: string) {
  const roles = (project.inputs.contractors ?? []).flatMap(provider =>
    (provider.contacts ?? []).filter(c => c.crmId === crmId).map(c =>
      [provider.company, provider.service, c.role, provider.date && dayLabel(provider.date)].filter(Boolean).join(' · ')));
  return [...new Set(roles.filter(Boolean))];
}

/** Use the completed directory's move dates, including repeat moves, before a planning target. */
export function contactHistory(contact: CrmContact, projects: Project[], crm: CrmContact[], history: CompletedClient[]) {
  const linked = relatedProjects(contact, projects, crm);
  const roles = new Map(linked.map(p => [p.id, contractorRoles(p, contact.id)]));
  const archived = sortMoves(completedMoves(history, projects, crm).filter(m =>
    m.crmId === contact.id || (m.projectId && roles.has(m.projectId))), 'date', true);
  const active = linked.filter(p => p.inputs.status !== 'archived').map(project => {
    const dates = project.schedule?.days.filter(d => validDate(d.date) && d.entries.some(e => /^phase-5-[12]$/.test(e.phaseId))).map(d => d.date);
    return { project, dates: dates?.length ? [...new Set(dates)].sort() : [] };
  });
  return { active, archived, roles };
}

/** Each published move day counts once, even with multiple shifts.
 * Drafts and unscheduled targets stay separate from actual move days. */
export function moveTimeline(active: ReturnType<typeof contactHistory>['active'], today: string) {
  const planned = active.filter(({project, dates}) => project.inputs.status === 'draft' || !dates.length)
    .map(({project, dates}) => ({project, date: dates[0] || project.inputs.targetMoveDate || ''}))
    .sort((a,b) => (a.date || 'z').localeCompare(b.date || 'z'));
  const moves = active.flatMap(({project,dates}) => project.inputs.status === 'draft' ? [] :
    dates.map(date => ({project, date}))).sort((a,b) => a.date.localeCompare(b.date));
  return {
    upcoming: moves.filter(m => m.date >= today),
    previous: moves.filter(m => m.date < today).reverse(),
    planned,
  };
}
