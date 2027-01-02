import type { AppState, CommunityGroup, CrmContact, CrmRelationship, ProjectInputs } from '../types';
import { communityMembers, emptyGroup, isCommunity, projectCommunity, ruleKeys } from './communities';
import { emptyContactDetails } from './contacts';
import { createRelationship } from './crmRelationships';
import { equal } from './sameStoredValue';

export type MergeSource = Pick<AppState, 'projects' | 'crmContacts' | 'crmRelationships' | 'communityGroups'>;
type ProjectPatch = Partial<Pick<ProjectInputs, 'contacts' | 'contractors' | 'communityId'>>;
type GroupPatch = { id: string; value?: CommunityGroup };

const combine = (values: string[], separator = '\n') => [...new Set(values.filter(Boolean))].join(separator);

function mergeDetails(keep: CrmContact, other: CrmContact, now: string) {
  const merged = { ...emptyContactDetails(), ...keep, updatedAt: now };
  const fields = { name: 'Name', company: 'Company', contactType: 'Type', workPhone: 'Work',
    cellPhone: 'Cell', email: 'Email', address: 'Address', serviceDescription: 'Service' };
  const alternatives: string[] = [];
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = other[key]?.trim();
    if (!value || merged[key]?.trim() === value) continue;
    // The kept record determines the type and a community's display name.
    if (!merged[key]?.trim() && key !== 'contactType' && !(key === 'company' && isCommunity(keep) && keep.name)) {
      merged[key] = value;
    } else alternatives.push(fields[key] + ' · ' + value);
  }
  merged.notes = combine([keep.notes, other.notes, alternatives.join('\n')], '\n\n');
  return merged;
}

function mergeHistory(rows: CrmRelationship[], keep: CrmContact, other: CrmContact, today: string, now: string) {
  const prior = rows.find(r => r.id === keep.id) ?? createRelationship(keep.id);
  const source = rows.find(r => r.id === other.id) ?? createRelationship(other.id);
  const blocked = [prior, source].some(r => r.status === 'Do not contact');
  const pending = [prior, source].filter(r => r.followUpDate || r.followUpNote)
    .sort((a,b) => (a.followUpDate || 'z').localeCompare(b.followUpDate || 'z'));
  const reminders = combine(pending.map(r => [r.followUpDate, r.followUpNote].filter(Boolean).join(' · ')));
  const note = combine([
    'Merged ' + (other.name || other.company) + ' into ' + (keep.name || keep.company) + '.',
    combine([prior.status, source.status], ' / '),
    reminders && (blocked ? 'Canceled follow-ups\n' : 'Prior follow-ups\n') + reminders,
  ]);
  const seen = new Set<string>();
  const activities = [...prior.activities, ...source.activities,
    { id: 'merge-' + other.id, date: today, kind: 'Note' as const, note }].map(a => {
    let id = a.id;
    while (seen.has(id)) id += '-2';
    seen.add(id);
    return id === a.id ? a : { ...a, id };
  });
  return {
    ...prior, activities, updatedAt: now, status: blocked ? 'Do not contact' : prior.status || source.status,
    followUpDate: blocked ? '' : pending[0]?.followUpDate || '',
    followUpNote: blocked ? '' : pending.length === 1 ? pending[0].followUpNote : reminders,
  };
}

function projectPatch(inputs: ProjectInputs, crm: CrmContact[], keep: CrmContact, other: CrmContact) {
  const patch: ProjectPatch = {};
  if (inputs.communityId === other.id || (isCommunity(other) && projectCommunity(inputs, crm)?.id === other.id)) {
    patch.communityId = keep.id;
  }
  if (inputs.contacts?.some(c => c.crmId === other.id)) {
    let linked = inputs.contacts.some(c => c.crmId === keep.id);
    patch.contacts = inputs.contacts.flatMap(c => {
      if (c.crmId !== other.id) return [c];
      if (linked) return [];
      linked = true;
      return [{ ...c, crmId: keep.id }];
    });
  }
  // One person may have several distinct assignments with one provider.
  if (inputs.contractors?.some(p => p.contacts?.some(c => c.crmId === other.id))) {
    patch.contractors = inputs.contractors.map(p => !p.contacts ? p : {
      ...p, contacts: p.contacts.map(c => c.crmId === other.id ? { ...c, crmId: keep.id } : c),
    });
  }
  return patch;
}

function mergeGroups(state: MergeSource, keep: CrmContact, other: CrmContact, crm: CrmContact[], blocked: boolean) {
  const original = new Map(state.communityGroups.map(group => [group.id, group]));
  const before = new Map(state.crmContacts.map(c => [c.id, c]));
  const relink = (id: string) => id === other.id ? keep.id : id;
  const changed: GroupPatch[] = [];
  const groups: CommunityGroup[] = [];
  const ids = new Set([...original.keys(), ...crm.filter(isCommunity).map(c => c.id)]);
  for (const id of ids) {
    if (id === other.id) {
      if (original.has(id)) changed.push({ id });
      continue;
    }
    const current = original.get(id);
    const group = current ?? emptyGroup(id);
    const joining = id === keep.id && isCommunity(keep);
    const from = joining ? original.get(other.id) : undefined;
    const office = id === keep.id ? keep : before.get(id);
    const excluded = new Set([...group.excludedIds, ...(from?.excludedIds ?? [])].map(relink));
    const members = new Map<string, Set<string>>();
    const add = (person: string, role: string) => {
      const key = relink(person);
      const roles = members.get(key) ?? new Set<string>();
      if (role) roles.add(role);
      members.set(key, roles);
    };
    for (const row of [...group.members, ...(from?.members ?? [])]) add(row.contactId, row.role);

    // Company-based memberships have no row. Make one explicit only if a
    // merge would otherwise lose the person or their position at that office.
    if (office && isCommunity(office)) {
      const implicit = new Map(communityMembers(office, crm).map(m => [m.contact.id, m.role]));
      for (const old of joining ? [before.get(id), other] : [office]) {
        if (!old) continue;
        for (const m of communityMembers(old, state.crmContacts, original.get(old.id))) {
          if (m.contact.id === old.id || (!joining && m.contact.id !== other.id && m.contact.id !== keep.id)) continue;
          const key = relink(m.contact.id);
          if (implicit.get(key) !== m.role || members.has(key) || excluded.has(key)) add(key, m.role);
        }
      }
    }

    const excludedIds = [...excluded]
      .filter(person => person !== id && !members.has(person));
    const coordinatorId = [group.coordinatorId, from?.coordinatorId].map(person => person && relink(person))
      .find(person => person && !(blocked && person === keep.id));
    const next: CommunityGroup = {
      ...group, coordinatorId, excludedIds,
      members: [...members].map(([contactId, roles]) => ({ contactId, role: [...roles].join(' / ') })),
    };
    if (from?.moveRules) {
      const rules = { ...group.moveRules };
      for (const key of ruleKeys) {
        const value = combine([rules[key] || '', from.moveRules[key] || '']);
        if (value) rules[key] = value;
      }
      next.moveRules = rules;
    }
    if (!equal(next, group)) {
      changed.push({ id, value: next });
      groups.push(next);
    } else if (current) groups.push(current);
  }
  return { groups, changed };
}

/** The preview and commit share exactly the same field selection and link changes.
 * Only review is sent to the protected RPC. The local snapshot never leaves the device. */
export function prepareMerge(state: MergeSource, keepId: string, otherId: string, today: string, now: string) {
  const keep = state.crmContacts.find(c => c.id === keepId);
  const other = state.crmContacts.find(c => c.id === otherId);
  if (!keep || !other || keepId === otherId || isCommunity(keep) !== isCommunity(other)) {
    throw new Error('Choose two people or two communities.');
  }
  const contact = mergeDetails(keep, other, now);
  const history = mergeHistory(state.crmRelationships, keep, other, today, now);
  const crmContacts = state.crmContacts.filter(c => c !== other).map(c => c === keep ? contact : c);
  const crmRelationships = [...state.crmRelationships.filter(r => r.id !== otherId && r.id !== keepId), history];
  const {groups, changed} = mergeGroups(state, contact, other, crmContacts, history.status === 'Do not contact');
  const patches: { id: string; version: string; patch: ProjectPatch }[] = [];
  const projects = state.projects.map(p => {
    const patch = projectPatch(p.inputs, state.crmContacts, keep, other);
    if (!Object.keys(patch).length) return p;
    patches.push({ id: p.id, version: p.updatedAt, patch });
    return { ...p, updatedAt: now, inputs: { ...p.inputs, ...patch } };
  });
  return {
    next: { crmContacts, crmRelationships, communityGroups: groups, projects },
    review: {
      contact, duplicate: otherId, history, projects: patches, groups: changed,
      keepVersion: keep.updatedAt, dropVersion: other.updatedAt,
      keepHistoryVersion: state.crmRelationships.find(r => r.id === keepId)?.updatedAt,
      dropHistoryVersion: state.crmRelationships.find(r => r.id === otherId)?.updatedAt,
    },
  };
}
