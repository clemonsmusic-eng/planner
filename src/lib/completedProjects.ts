import type { CrmContact, Project } from '../types';
import { resolveContact } from './contacts';
import { projectCommunity } from './communities';

export interface DirectoryContact {
  name: string;
  relationship: string;
  poa: boolean;
  /** Keep couples together when the source gives only a shared relationship. */
  pair?: string;
}

/** Historical records are read separately from the editable project sync store. */
export interface CompletedClient {
  id: string;
  project_id: string | null;
  crm_id: string | null;
  first_name: string;
  last_name: string;
  nickname: string;
  community: string;
  room: string;
  move_date: string | null;
  month_day: string;
  move_type: string;
  contacts: DirectoryContact[];
  pets: string;
  notes: string;
}

export interface CompletedMove {
  id: string;
  name: string;
  lastName: string;
  nickname: string;
  projectId?: string;
  projectName: string;
  clientName: string;
  community: string;
  location: string;
  crmId?: string;
  room: string;
  date: string;
  monthDay: string;
  moveType: string;
  contacts: DirectoryContact[];
  pets: string;
  notes: string;
}

function projectContacts(project: Project | undefined, crm: CrmContact[]): DirectoryContact[] {
  return (project?.inputs.contacts ?? []).flatMap((row) => {
    const { details } = resolveContact(row, crm);
    const relationship = details.contactType?.trim() || '';
    if (!details.name || !/\b(poa|poc|family|relative|daughter|son|wife|husband|spouse|caregiver|power of attorney)\b/i.test(relationship)) return [];
    // A joint POA/POC label does not establish power of attorney.
    return [{ name: details.name, relationship, poa: /^(poa|power of attorney)$/i.test(relationship) }];
  });
}

function moveFor(history: CompletedClient | undefined, project: Project | undefined, crm: CrmContact[]): CompletedMove {
  const inputs = project?.inputs;
  const clientName = inputs?.clientName?.trim() || '';
  const projectName = inputs?.projectName?.trim() || '';
  const editable = inputs?.fromCompletedHistory;
  const name = history && !editable
    ? [history.first_name, history.last_name].filter(Boolean).join(' ')
    : clientName || projectName || 'Unnamed project';
  const location = editable ? inputs.community.trim() : history?.community || inputs?.community?.trim() || '';
  // A change of community replaces the old roster in project inputs.
  const keepLink = !editable || (inputs.communityId ? inputs.communityId === history?.crm_id :
    inputs.contacts?.some((row) => row.crmId === history?.crm_id));
  const linked = crm.find((c) => keepLink && c.id === history?.crm_id)
    ?? projectCommunity({ community: location, communityId: inputs?.communityId, contacts: inputs?.contacts }, crm);
  const contacts = [...(history?.contacts ?? [])];
  for (const person of projectContacts(project, crm)) {
    if (!contacts.some((c) => c.name.toLowerCase() === person.name.toLowerCase())) contacts.push(person);
  }
  // Original calendar dates take priority over separate planning targets.
  const date = editable ? inputs.targetMoveDate :
    history?.move_date || (history?.month_day ? '' : inputs?.completedMoveDate || inputs?.targetMoveDate || project?.schedule?.suggestedDates?.moveDay || '');
  return {
    id: history ? 'client-' + history.id : 'project-' + project!.id,
    name,
    lastName: (!editable && history?.last_name) || name.split(/\s+/).pop() || name,
    nickname: history?.nickname || '',
    projectId: project?.id,
    projectName,
    clientName,
    community: linked?.company || linked?.name || location,
    location: location || inputs?.destinationAddress || inputs?.originAddress || '',
    crmId: linked?.id,
    room: inputs?.roomNumber ?? history?.room ?? '',
    date,
    monthDay: date ? '' : history?.month_day || inputs?.moveMonthDay || '',
    moveType: editable ? inputs.moveType : history?.move_type || inputs?.moveType || '',
    contacts,
    pets: history?.pets || '',
    notes: [history?.notes, inputs?.specialNotes].filter(Boolean).join('\n'),
  };
}

/** Join only explicit matches. Households can move more than once. */
export function completedMoves(history: CompletedClient[], projects: Project[], crm: CrmContact[]): CompletedMove[] {
  const archived = new Map(projects.filter((p) => p.inputs.status === 'archived').map((p) => [p.id, p]));
  const moves = history.map((client) => {
    const match = client.project_id ? archived.get(client.project_id) : undefined;
    if (match) archived.delete(match.id);
    return moveFor(client, match, crm);
  });
  for (const project of archived.values()) moves.push(moveFor(undefined, project, crm));
  return moves;
}

export type DirectorySort = 'name' | 'community' | 'date';
const collator = new Intl.Collator('en-US', { sensitivity: 'base', numeric: true });
const compare = collator.compare;
const byName = (a: CompletedMove, b: CompletedMove) => compare(a.lastName, b.lastName) || compare(a.name, b.name);

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export function moveDateLabel(move: CompletedMove): string {
  if (!move.date) return move.monthDay || '—';
  const date = new Date(move.date);
  return Number.isNaN(date.valueOf()) ? move.date : dateFormat.format(date);
}

export function sortMoves(moves: CompletedMove[], sort: DirectorySort, descending: boolean): CompletedMove[] {
  const direction = descending ? -1 : 1;
  return [...moves].sort((a, b) => {
    if (sort === 'date') {
      // Show yearless dates after complete dates and leave blanks last in either direction.
      const rank = (m: CompletedMove) => m.date ? 0 : m.monthDay ? 1 : 2;
      return rank(a) - rank(b) || direction * compare(a.date || a.monthDay, b.date || b.monthDay) || byName(a, b);
    }
    if (sort === 'community') {
      const left = a.community || a.location;
      const right = b.community || b.location;
      return Number(!left) - Number(!right) || direction * compare(left, right) || byName(a, b);
    }
    return direction * byName(a, b) || compare(b.date, a.date);
  });
}

export function matchesMove(move: CompletedMove, query: string): boolean {
  const terms = query.toLowerCase().trim().split(/\s+/);
  const text = [
    move.name, move.nickname, move.projectName, move.clientName,
    move.community, move.location, move.room, move.moveType, move.date, moveDateLabel(move),
    move.pets, move.notes, ...move.contacts.flatMap((p) => [p.name, p.relationship, p.pair, p.poa ? 'POA Power of attorney' : '']),
  ].join(' ').toLowerCase();
  return terms.every((term) => text.includes(term));
}
