import { can, canOpenTab } from './access';
import { communityMembers, communityName, isCommunity } from './communities';
import { dayLabel } from './crmRelationships';
import type { AppState, ContactDetails, Project, ProjectStatus } from '../types';

type SearchState = Pick<AppState, 'access' | 'projects' | 'crmContacts' | 'communityGroups' | 'crmRelationships'>;
export type SearchHit = {
  id: string;
  kind: ProjectStatus | 'community' | 'contact';
  title: string;
  detail: string;
  blocked?: boolean;
};

type SearchRow = {
  hit: SearchHit;
  name: string;
  text: string;
  contexts: { text: string; label: string }[];
};

const normalize = (value: string) => value.normalize('NFKD').toLowerCase()
  .replace(/\p{M}|['’]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const join = (...fields: (string | undefined)[]) =>
  [...new Set(fields.map(s => s?.trim()).filter(Boolean))].join(' · ');

function contactFields(c: ContactDetails) {
  return join(c.name, c.company, c.contactType, c.address, c.email, c.workPhone, c.cellPhone);
}

// Include a punctuation-free copy of each phone number for pasted numbers.
function searchable(text: string) {
  const numbers = text.match(/\+?\d[\d\s().-]{5,}\d/g) ?? [];
  return normalize([text, ...numbers.map(n => n.replace(/\D/g, ''))].join(' '));
}

/** Build an in-memory index from the current role's allowed fields. A hidden
 * field must not affect even the number or order of search results. */
export function plannerSearchIndex(state: SearchState, canEditProject: (project: Project) => boolean) {
  const rows: SearchRow[] = [];
  const level = state.access.level;
  const projectDetails = canOpenTab(level, 'inputs');
  const directory = can(level, 'crm') && canOpenTab(level, 'crm');
  const seen = new Set<string>();
  const crm = new Map(directory ? state.crmContacts.map(c => [c.id, c]) : []);
  function add(hit: SearchHit, text: string, contexts: string[]) {
    const key = (hit.kind === 'community' || hit.kind === 'contact' ? 'c:' : 'p:') + hit.id;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      hit, name: normalize(hit.title), text: searchable(join(hit.title, text)),
      contexts: [...new Set(contexts.filter(Boolean))].map(label => ({ label, text: searchable(label) })),
    });
  }

  for (const p of state.projects) {
    const i = p.inputs;
    const kind = i.status ?? 'active';
    if (!projectDetails && kind !== 'active') continue;
    if (level === 'pm' && !canEditProject(p)) continue;
    const title = i.clientName?.trim() || i.projectName?.trim() || 'Untitled project';
    const names = join(i.clientName, i.projectName, i.community);
    if (!projectDetails) {
      add({ id: p.id, kind, title, detail: i.community || '' }, names, []);
      continue;
    }
    const date = i.completedMoveDate || i.targetMoveDate;
    const detail = join(i.community, i.roomNumber && 'Room ' + i.roomNumber,
      date ? dayLabel(date) : i.moveMonthDay, i.projectName !== title ? i.projectName : '');
    const contexts = [i.originAddress || '', i.destinationAddress || ''];
    // PM search includes project-specific contacts but does not read through
    // links into the admin directory.
    for (const row of i.contacts ?? []) {
      const contact = row.crmId ? crm.get(row.crmId) : row.details;
      if (contact) contexts.push(contactFields(contact));
    }
    for (const vendor of i.contractors ?? []) {
      const company = join(vendor.company, vendor.service);
      contexts.push(company);
      for (const person of vendor.contacts ?? []) {
        const details = person.crmId ? crm.get(person.crmId) : person.details;
        contexts.push(join(company, person.role, details && contactFields(details)));
      }
    }
    for (const stop of i.extraStops ?? []) {
      contexts.push(join(stop.name, stop.kind, stop.address, stop.unit, stop.contactName, stop.phone));
    }
    add({ id: p.id, kind, title, detail }, join(names, detail, date, kind), contexts);
  }

  if (directory) {
    const roles = new Map<string, string[]>();
    const groups = new Map(state.communityGroups.map(g => [g.id, g]));
    for (const community of crm.values()) {
      if (!isCommunity(community)) continue;
      for (const { contact, role, coordinator } of communityMembers(community, state.crmContacts, groups.get(community.id))) {
        const context = join(communityName(community), role, coordinator ? 'Coordinator' : '');
        roles.set(contact.id, [...(roles.get(contact.id) ?? []), context]);
      }
    }
    const blocked = new Set(state.crmRelationships.filter(r => r.status === 'Do not contact').map(r => r.id));
    for (const c of crm.values()) {
      const community = isCommunity(c);
      const title = (community ? communityName(c) : c.name?.trim() || c.company?.trim()) || 'Untitled contact';
      const detail = join(c.company !== title ? c.company : '', c.name !== title ? c.name : '',
        community ? '' : c.contactType, c.address, c.email || c.cellPhone || c.workPhone);
      add({ id: c.id, kind: community ? 'community' : 'contact', title, detail, blocked: blocked.has(c.id) },
        join(c.name, c.company, c.contactType), [...(roles.get(c.id) ?? []), c.address, c.email, c.workPhone, c.cellPhone]);
    }
  }
  return rows;
}

export function searchPlanner(rows: SearchRow[], query: string) {
  const name = normalize(query.trim().replace(/^\+?1(?=(?:\D*\d){10}\D*$)/, ''));
  if (!name) return [];
  const words = name.split(' ');
  const results: { rank: number; hit: SearchHit }[] = [];
  for (const row of rows) {
    const remaining = words.filter(word => !row.text.includes(word));
    // Match a role and its community together, even if someone holds
    // different roles at several communities.
    const context = remaining.length ? row.contexts.find(c => remaining.every(w => c.text.includes(w))) : undefined;
    if (remaining.length && !context) continue;
    const rank = row.name === name ? 0 : row.name.startsWith(name) ? 1 :
      row.name.includes(name) ? 2 : context ? 4 : 3;
    const hit = context
      ? { ...row.hit, detail: join(...context.label.split(' · '), ...row.hit.detail.split(' · ')) }
      : row.hit;
    results.push({ rank, hit });
  }
  return results.sort((a, b) => a.rank - b.rank ||
    a.hit.title.localeCompare(b.hit.title) || a.hit.detail.localeCompare(b.hit.detail) ||
    a.hit.id.localeCompare(b.hit.id)).map(r => r.hit);
}
