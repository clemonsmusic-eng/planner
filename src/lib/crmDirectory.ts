import type { ContactDetails, CrmContact, Project } from '../types';

import { followUpTiming, relatedProjects, type ContactMetrics } from './crmRelationships';
import { projectContactLinks } from './contacts';
import { toISODate } from './dateUtils';

export const columns = [
  { key: 'company', label: 'Company', width: 200 },
  { key: 'name', label: 'Contact', width: 140 },
  { key: 'contactType', label: 'Type', width: 132 },
  { key: 'followUpDate', label: 'Follow-up', width: 136 },
  { key: 'lastInteraction', label: 'Last contact', width: 140 },
  { key: 'relationship', label: 'Relationship', width: 146 },
  { key: 'workPhone', label: 'Work phone', width: 136 },
  { key: 'cellPhone', label: 'Cell phone', width: 136 },
  { key: 'email', label: 'Email', width: 176 },
  { key: 'address', label: 'Address', width: 220 },
  { key: 'serviceDescription', label: 'Service', width: 180 },
  { key: 'notes', label: 'Notes', width: 220 },
  { key: 'projects', label: 'Projects', width: 116 },
] as const;

export type Column = typeof columns[number]['key'];
export const defaultColumns: Column[] = ['company', 'name', 'contactType', 'followUpDate', 'workPhone', 'cellPhone', 'email'];
export const views = {
  all: 'All contacts',
  community: 'Communities',
  people: 'People',
  linked: 'Linked to projects',
  missing: 'Missing details',
  overdue: 'Overdue',
  today: 'Due today',
  soon: 'Next 7 days',
  scheduled: 'All follow-ups',
  duplicates: 'Possible duplicates',
};
export type View = keyof typeof views;
export interface DirectoryOptions {
  query: string;
  view: View;
  type: string;
  relationship?: string;
  sort: Column;
  descending: boolean;
}
export const cleanView: DirectoryOptions = { query: '', view: 'all', type: '', sort: 'company', descending: false };

export function linkedCounts(projects: Project[], contacts: CrmContact[] = []) {
  const counts = new Map<string, number>();
  for (const { inputs } of projects) {
    const ids = new Set(projectContactLinks(inputs).map((row) => row.crmId));
    for (const id of ids) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  // Include community-only project links as in the contact profile, counting a direct link only once.
  for (const contact of contacts) {
    if (contact.contactType?.trim().toLowerCase() !== 'community') continue;
    const count = relatedProjects(contact, projects).length;
    if (count) counts.set(contact.id, count);
  }
  return counts;
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const digits = (text: string) => text.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const fields = columns.map(({ key }) => key).filter((key): key is keyof ContactDetails =>
  key !== 'projects' && key !== 'followUpDate' && key !== 'lastInteraction' && key !== 'relationship');

function hasMatch(row: CrmContact, query: string) {
  if (!query) return true;
  if (/^[\d+().\s-]+$/.test(query)) {
    const phone = digits(query);
    if (phone && [row.workPhone, row.cellPhone].some((number) => digits(number || '').includes(phone))) return true;
  }
  const text = normalize(fields.map((key) => row[key]).join(' '));
  return query.split(' ').every((word) => text.includes(word));
}

export function directoryRows(
  contacts: CrmContact[], counts: Map<string, number>, options: DirectoryOptions,
  metrics = new Map<string, ContactMetrics>(), today = toISODate(new Date())
) {
  const { type, view, sort, descending, relationship } = options;
  const extra = (row: CrmContact & Partial<ContactMetrics>) => metrics.get(row.id) ?? row;
  const query = normalize(options.query);
  const filtered = contacts.filter((row) => {
    const details = extra(row);
    if (relationship && relationship !== (details.relationship || 'Unset')) return false;
    if (view === 'duplicates' && !details.duplicate) return false;
    if (view === 'scheduled' && !details.followUpDate) return false;
    if (['overdue', 'today', 'soon'].includes(view) && followUpTiming(details.followUpDate ?? '', today) !== view) return false;
    if (type && row.contactType?.trim() !== type) return false;
    if (view === 'community' && normalize(row.contactType || '') !== 'community') return false;
    if (view === 'people' && !row.name?.trim()) return false;
    if (view === 'linked' && !counts.has(row.id)) return false;
    if (view === 'missing' && row.email?.trim() && (row.workPhone?.trim() || row.cellPhone?.trim())) return false;
    return hasMatch(row, query);
  });
  function value(row: CrmContact) {
    if (sort === 'projects') return String(counts.get(row.id) ?? 0);
    if (sort === 'followUpDate' || sort === 'lastInteraction' || sort === 'relationship') return extra(row)[sort] || '';
    const text = row[sort]?.trim() || '';
    return sort === 'workPhone' || sort === 'cellPhone' ? digits(text) : text;
  }
  return filtered.sort((a, b) => {
    const left = value(a);
    const right = value(b);
    // Missing values stay at the bottom, even when sorting in reverse.
    return Number(!left) - Number(!right) ||
      collator.compare(left, right) * (descending ? -1 : 1) ||
      collator.compare(a.company || '', b.company || '') || collator.compare(a.name || '', b.name || '');
  });
}

/** Compare only user-editable values. A sync may replace an object or its timestamps. */
export function sameContact(a: CrmContact, b: CrmContact) {
  return a.id === b.id && fields.every((key) => (a[key] ?? '') === (b[key] ?? ''));
}

export function prepareContactSave(draft: CrmContact, original: CrmContact | null, latest: CrmContact[]) {
  const updated = { ...draft };
  for (const key of fields) updated[key] = (draft[key] || '').trim();
  const current = latest.find((row) => row.id === draft.id);
  if (original && !current) return { error: 'This contact was deleted on another device. Cancel to refresh the list.' } as const;
  if (original && current) {
    for (const key of fields) {
      const before = (original[key] || '').trim();
      const after = (current[key] || '').trim();
      if (updated[key] === before) updated[key] = current[key] ?? '';
      else if (after !== before && after !== updated[key]) {
        return { error: 'This field also changed on another device. Copy your changes and reopen the contact to review the latest version.', field: key } as const;
      }
    }
  }
  // A concurrent removal of the other identifying field must not leave a blank contact.
  if (!updated.company.trim() && !updated.name.trim()) return { error: 'Enter a company or contact name.' } as const;
  if (current && sameContact(current, updated)) return { contacts: latest } as const;
  updated.updatedAt = new Date().toISOString();
  return { contacts: original
    ? latest.map((row) => row.id === draft.id ? { ...row, ...updated } : row)
    : [...latest, updated] } as const;
}
