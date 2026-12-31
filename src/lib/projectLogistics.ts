import { equal } from './sameStoredValue';
import type { CrmContact, MoveStop, Project, ProjectContractor } from '../types';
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

export function contractorPeople(provider: ProjectContractor, crm: CrmContact[]) {
  return provider.contacts.map(row => {
    const { details, missing } = resolveContact(row, crm);
    const manual: string[] = [];
    const numbers = new Map<string, { label: string; display: string; href: string }>();
    for (const [label, display] of [['Cell', details.cellPhone], ['Work', details.workPhone]]) {
      const href = phoneHref(display);
      if (!href && display?.trim()) manual.push(label + ' · ' + display);
      if (href && !numbers.has(href)) numbers.set(href, { label, display, href });
    }
    const email = details.email?.trim() || '';
    return {
      id: row.id, primary: !!row.primary, manual, missing, role: row.role, phones: Array.from(numbers.values()),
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
