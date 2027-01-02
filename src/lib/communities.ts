import type { CommunityGroup, CrmContact, ProjectInputs } from '../types';

const normalized = (s?: string) => s?.trim().replace(/\s+/g, ' ').toLowerCase() || '';
export const communityName = (c: CrmContact) => c.company?.trim() || c.name?.trim() || '';
export const isCommunity = (c: CrmContact) => normalized(c.contactType) === 'community';
export function communityRecords(crm: CrmContact[]) {
  return crm.filter(c => isCommunity(c) && communityName(c))
    .sort((a,b) => communityName(a).localeCompare(communityName(b)));
}
export const emptyGroup = (id: string): CommunityGroup => ({ id, members: [], excludedIds: [] });

export function setMembership(group: CommunityGroup, contactId: string, role: string | null): CommunityGroup {
  if (!contactId || (contactId === group.id && role === null)) return group;
  const members = group.members.filter(m => m.contactId !== contactId);
  const excludedIds = group.excludedIds.filter(id => id !== contactId);
  if (role === null) excludedIds.push(contactId);
  else members.push({ contactId, role });
  return { ...group, members, excludedIds,
    coordinatorId: role === null && group.coordinatorId === contactId ? undefined : group.coordinatorId };
}

export function communityMembers(community: CrmContact, crm: CrmContact[], group?: CommunityGroup) {
  const directory = group?.id === community.id ? group : undefined;
  const name = normalized(communityName(community));
  const uniqueName = !crm.some(c => c.id !== community.id && isCommunity(c) && normalized(communityName(c)) === name);
  const explicit = new Map(directory?.members.map(m => [m.contactId, m.role]));
  const excluded = new Set(directory?.excludedIds);
  // Preserve existing company-based associations. Only a deliberate selection
  // can designate a coordinator or associate someone at a different company.
  const contacts = [community, ...crm.filter(c =>
    c.id !== community.id && !excluded.has(c.id) &&
    (explicit.has(c.id) || (!isCommunity(c) && !!name && uniqueName && normalized(c.company) === name)))];
  return contacts.map(contact => ({
    contact,
    role: explicit.get(contact.id)?.trim() || (contact.id === community.id ? 'Main office' : contact.contactType || 'Contact'),
    coordinator: directory?.coordinatorId === contact.id,
  }));
}

/** Previously saved projects have a community name and usually a linked
 * CRM record. Never guess between two identically named communities. */
export function projectCommunity(inputs: Pick<ProjectInputs,'community'|'contacts'|'communityId'>, crm: CrmContact[]) {
  if (inputs.communityId) return crm.find(c => c.id === inputs.communityId && isCommunity(c));
  const name = normalized(inputs.community);
  if (!name) return;
  const records = crm.filter(isCommunity);
  const matches = records.filter(c => normalized(communityName(c)) === name);
  if (matches.length === 1) return matches[0];
  const linked = matches.filter(c => inputs.contacts?.some(r => r.crmId === c.id));
  return linked.length === 1 ? linked[0] : undefined;
}

export const ruleFields = {
  elevator: { label: 'Elevator reservations', example: 'Reserve the service elevator 48 hours in advance' },
  insurance: { label: 'Insurance requirements', example: 'Certificate holder and coverage requirements' },
  loadingDock: { label: 'Loading dock', example: 'Entrance, truck size limits and access instructions' },
  hours: { label: 'Permitted move hours', example: 'Monday–Friday, 9 am–4 pm' },
} as const;
export const ruleKeys = Object.keys(ruleFields) as (keyof typeof ruleFields)[];
export function cleanMoveRules(rules: CommunityGroup['moveRules']): CommunityGroup['moveRules'] {
  const result: NonNullable<CommunityGroup['moveRules']> = {};
  for (const key of ruleKeys) {
    const text = rules?.[key];
    if (typeof text === 'string' && text.trim()) result[key] = text.trim();
  }
  return Object.keys(result).length ? result : undefined;
}

export function communityGroupFromRow(id: string, raw: unknown): CommunityGroup {
  const value = raw as Partial<CommunityGroup> | null;
  const members = Array.isArray(value?.members) ? value.members.filter(m =>
    typeof m?.contactId === 'string' && typeof m.role === 'string') : [];
  const excludedIds = Array.isArray(value?.excludedIds) ? value.excludedIds.filter(x => typeof x === 'string' && x !== id) : [];
  const coordinatorId = typeof value?.coordinatorId === 'string' ? value.coordinatorId : undefined;
  const moveRules = cleanMoveRules(value?.moveRules);
  return { id, members, excludedIds, coordinatorId, ...(moveRules ? {moveRules} : {}) };
}
