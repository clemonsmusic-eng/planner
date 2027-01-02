import { isValid, parseISO } from 'date-fns';
import { equal } from './sameStoredValue';
import { publishedMoves } from './moveDay';
import type { ContractorContact, CrmContact, CrmRelationship, MoveStop, Project, ProjectContractor, ShiftTimeSettings } from '../types';
import { resolveContact } from './contacts';

export const placements = {
  before: 'Before origin',
  between: 'Before destination',
  after: 'After destination',
};

export function orderedStops(stops: MoveStop[], date?: string) {
  return (['before', 'between', 'after'] as const).flatMap(position =>
    stops.filter(s => s.position === position && (!date || !s.date || s.date === date)));
}

/** Keep the extension in the displayed number, never concatenate it with the phone number. */
export function phoneHref(phone?: string): string | undefined {
  const main = phone?.trim().split(/(?:ext\.?|x|#)\s*\d+/i)[0].trim();
  if (!main || !/^\+?[0-9().\s-]+$/.test(main)) return;
  const digits = main.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return;
  return 'tel:' + (main.startsWith('+') ? '+' : '') + digits;
}

export function contractorPeople(provider: ProjectContractor, crm: CrmContact[], relationships: CrmRelationship[] = []) {
  const blockedIds = new Set(relationships.filter(r => r.status === 'Do not contact').map(r => r.id));
  return provider.contacts.map(row => {
    const { details, missing } = resolveContact(row, crm);
    const blocked = !!row.crmId && blockedIds.has(row.crmId);
    const manual: string[] = [];
    const numbers = new Map<string, { label: string; display: string; href: string }>();
    for (const [label, display] of [['Cell', details.cellPhone], ['Work', details.workPhone]]) {
      if (blocked) break;
      const href = phoneHref(display);
      if (!href && display?.trim()) manual.push(label + ' · ' + display);
      if (href && !numbers.has(href)) numbers.set(href, { label, display, href });
    }
    const email = blocked ? '' : details.email?.trim() || '';
    return {
      id: row.id, primary: !!row.primary, manual, missing, blocked, role: row.role, phones: Array.from(numbers.values()),
      name: missing ? 'CRM contact unavailable' : details.name || details.company || row.role || 'Contact',
      email, mailto: /^[^\s<>,;:?&#%"@]+@[^\s<>,;:?&#%"@]+\.[^\s<>,;:?&#%"@]+$/.test(email)
        ? 'mailto:' + encodeURIComponent(email).replace('%40', '@') : undefined,
    };
  }).sort((a,b) => Number(b.primary) - Number(a.primary) ||
    Number(/driver/i.test(b.role)) - Number(/driver/i.test(a.role)));
}

export function moveContractors(project: Project, date?: string) {
  return (project.inputs.contractors ?? []).filter(c => !date || !c.date || c.date === date);
}

function hasStamp(provider: ProjectContractor): boolean {
  const stamp = provider.confirmedAt;
  return typeof stamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp) && isValid(parseISO(stamp));
}

// Anchor undated bookings to the published move windows only. Reassigning
// crew or entering another identical shift does not change the appointment.
function moveWindows(project: Project, times: ShiftTimeSettings) {
  // Archiving a completed move keeps the service confirmation in its history.
  const source: Project = project.inputs.status === 'archived'
    ? { ...project, inputs: { ...project.inputs, status:'active' } } : project;
  const windows = publishedMoves([source], times).flatMap(visit =>
    visit.shifts.map(s => [visit.date, s.start, s.entries[0].hours].join('/')));
  return JSON.stringify([...new Set(windows)].sort());
}

export function contractorConfirmed(provider: ProjectContractor, project: Project, times: ShiftTimeSettings): boolean {
  return hasStamp(provider) && (!!provider.date || provider.confirmedSchedule === moveWindows(project, times));
}

/** One acknowledgement per booked service. An undated entry covers all its move days. */
export function setContractorConfirmation(project: Project, provider: ProjectContractor, confirmed: boolean, times: ShiftTimeSettings) {
  const next = { ...provider };
  if (!confirmed) {
    delete next.confirmedAt;
    delete next.confirmedSchedule;
  } else if (!contractorConfirmed(provider, project, times)) {
    next.confirmedAt = new Date().toISOString();
    if (provider.date) delete next.confirmedSchedule;
    else next.confirmedSchedule = moveWindows(project, times);
  }
  return changeRow(project.inputs.contractors ?? [], provider, next);
}

export function suggestedPrimary(rows: ContractorContact[]) {
  return rows.find(c => /\bdriver\b/i.test(c.role))?.id ?? rows[0]?.id;
}

const normal = (s?: string) => s?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
const numberKey = (s?: string) => normal(s).replace(/[\s().-]/g, '');

/** Compare the actual booking, ignoring office notes, phone punctuation and contact row IDs.
 * A CRM link identifies a person without copying their private details into this project. */
function booking(provider: ProjectContractor) {
  const primary = provider.contacts.find(c => c.primary)?.id ?? suggestedPrimary(provider.contacts);
  return {
    company: normal(provider.company), service: normal(provider.service), date: provider.date || '',
    time: normal(provider.time),
    people: provider.contacts.map(c => {
      const person = c.crmId ? [c.crmId] : [null, normal(c.details?.name), numberKey(c.details?.workPhone),
        numberKey(c.details?.cellPhone), normal(c.details?.email)];
      return JSON.stringify([c.id === primary, normal(c.role) || 'contact', ...person]);
    }).sort(),
  };
}

/** The editor can keep or clear an existing timestamp, never create one. */
export function contractorAfterEdit(original: ProjectContractor | undefined, draft: ProjectContractor) {
  const next = { ...draft };
  if (original && original.id === draft.id && hasStamp(original) && equal(booking(original), booking(draft))) {
    next.confirmedAt = original.confirmedAt;
    if (original.confirmedSchedule) next.confirmedSchedule = original.confirmedSchedule;
    else delete next.confirmedSchedule;
  } else {
    delete next.confirmedAt;
    delete next.confirmedSchedule;
  }
  return next;
}

export function reorderStop(stops: MoveStop[], id: string, direction: -1 | 1) {
  const ordered = orderedStops(stops);
  const index = ordered.findIndex(s => s.id === id);
  const other = index + direction;
  if (index === -1 || !ordered[other] || ordered[other].position !== ordered[index].position) return stops;
  [ordered[index], ordered[other]] = [ordered[other], ordered[index]];
  return ordered;
}

/** A form may stay open while other data arrives from another device. Only
 * replace its original item. Never bring a removed item back or lose a newer edit. */
export function changeRow<T extends { id: string }>(rows: T[], initial: T | undefined, next?: T) {
  const id = initial?.id ?? next?.id;
  const current = rows.find(row => row.id === id);
  if (!id || (next && next.id !== id) || !equal(current, initial)) {
    throw new Error('This entry changed on another device. Close this form and review the current version before editing.');
  }
  if (!next) return rows.filter(row => row.id !== id);
  if (!initial) return [...rows, next];
  return rows.map(row => row.id === id ? next : row);
}
