import type { AppState, Project } from '../types';
import { communityMembers, projectCommunity } from './communities';
import { dayLabel, validDate } from './crmRelationships';
import { contractorConfirmed, contractorPeople, phoneHref } from './projectLogistics';

export interface CoordinationCheck {
  group: 'coordinators' | 'contractors' | 'stops';
  key: string;
  date: string;
  title: string;
  detail: string;
  /** Only a published visit can be opened directly in Move Day. */
  destination: 'plan' | 'inputs' | 'move-day';
  view?: 'contacts' | 'brief';
}

/** Service appointments may fall outside move days. Stops belong to a move
 * route, so a stop stranded by a schedule edit needs a new date. Never
 * silently move a booking or copy a confirmation onto another date. */
export function coordinationChecks(
  state: AppState, project: Project, today: string, moves: string[],
): CoordinationCheck[] {
  if (state.access.level === 'team' || (project.inputs.status ?? 'active') !== 'active') return [];
  const inputs = project.inputs;
  const next = moves.find(d => d >= today);
  const target = !moves.length && validDate(inputs.targetMoveDate) && inputs.targetMoveDate >= today
    ? inputs.targetMoveDate : undefined;
  const expected = next || target;
  const checks: CoordinationCheck[] = [];
  const blocked = new Set((state.crmRelationships ?? []).filter(r => r.status === 'Do not contact').map(r => r.id));

  if (expected && (inputs.communityId || inputs.community?.trim())) {
    const office = projectCommunity(inputs, state.crmContacts);
    const group = state.communityGroups?.find(g => g.id === office?.id);
    const person = office && communityMembers(office, state.crmContacts, group).find(m => m.coordinator)?.contact;
    const issue = !office ? 'Link the project to the right CRM community.' :
      !person ? 'Select a Move Day coordinator for this community.' :
      blocked.has(person.id) ? 'This coordinator is marked Do not contact. Choose another person.' :
      !phoneHref(person.cellPhone) && !phoneHref(person.workPhone) ? 'Add a phone number for the Move Day coordinator.' : '';
    if (issue) checks.push({
      group:'coordinators', key:office?.id ?? 'unlinked', date:expected, title:'Check community coordination',
      detail:issue + (state.access.level === 'pm' && office ? ' Ask an admin to update the CRM.' : ''),
      destination:office && next ? 'move-day' : 'inputs',
    });
  }

  for (const provider of inputs.contractors ?? []) {
    const date = provider.date || expected;
    if (!date || !validDate(date) || date < today) continue;
    const confirmed = contractorConfirmed(provider, project, state.shiftTimes);
    const person = contractorPeople(provider, state.crmContacts, state.crmRelationships)[0];
    const issues = [
      !confirmed && (provider.confirmedAt ? 'Schedule changed. Confirm the new timing.' : 'Confirmation pending.'),
      person?.blocked ? 'Choose a different primary contact.' :
        person?.missing ? 'Replace the missing CRM contact.' :
        !person?.phones.length && 'Add a phone number for the primary contact.',
    ].filter(Boolean);
    if (issues.length) checks.push({
      group:'contractors', key:provider.id, date,
      title:(confirmed ? 'Check contact for ' : 'Confirm ') + (provider.company || provider.service),
      detail:[provider.service, dayLabel(date), provider.time, ...issues].filter(Boolean).join(' · '),
      destination:moves.includes(date) ? 'move-day' : 'plan', view:'contacts',
    });
  }

  for (const stop of inputs.extraStops ?? []) {
    const date = stop.date || expected;
    if (!date || !validDate(date)) continue;
    const unmatched = !!stop.date && !moves.includes(date) && !!moves.length;
    // Keep a past, unmatched stop visible when the move itself was postponed.
    if (date < today && !(unmatched && next)) continue;
    const issues = [
      !stop.address?.trim() && 'Add the street address.',
      unmatched && 'No published move on ' + dayLabel(date) + '. Check the stop date.',
    ].filter(Boolean);
    if (issues.length) checks.push({
      group:'stops', key:stop.id, date:unmatched && next && (date < today || next < date) ? next : date,
      title:'Check stop · ' + stop.name, detail:issues.join(' '),
      destination:moves.includes(date) ? 'move-day' : 'plan', view:'brief',
    });
  }
  return checks;
}
