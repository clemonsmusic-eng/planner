import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CommunityGroup, CrmContact } from '../types';
import { useApp, useBeforeUnload } from '../store/AppContext';
import { cleanMoveRules, ruleFields, ruleKeys, communityMembers, communityName, communityRecords, emptyGroup, isCommunity, setMembership } from '../lib/communities';
import { contactSummary } from '../lib/contacts';
import { equal } from '../lib/sameStoredValue';
import { CrmContactEditor } from './CrmContactEditor';
import { ProjectHistory } from './ProjectHistory';

const field = 'block min-h-11 w-full min-w-0 rounded-lg border border-ios-gray-300 bg-white px-3 py-2 text-base font-normal focus:outline-teal-700';
const action = 'min-h-11 rounded-lg px-3 font-semibold text-[13px] text-teal-800 bg-teal-50 hover:bg-teal-100';
const primary = 'min-h-11 rounded-lg px-4 font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50';
const roles = ['Executive director', 'Sales director', 'Move coordinator', 'Facilities manager', 'Business office manager', 'Maintenance', 'Concierge', 'Front desk'];
const name = (c: CrmContact) => c.name || c.company || 'Unnamed contact';
const details = (c: CrmContact) => [c.cellPhone, c.workPhone, c.email].filter(Boolean).join(' · ');
const matches = (query: string, values: string[]) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase());

function Groups({ select, create }: { select: (id: string) => void; create: () => void }) {
  const { state: { crmContacts, communityGroups } } = useApp();
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const byId = new Map(communityGroups.map(g => [g.id, g]));
    return communityRecords(crmContacts).map(community => {
      const people = communityMembers(community, crmContacts, byId.get(community.id));
      return { community, people, lead: people.find(p => p.coordinator) };
    });
  }, [crmContacts, communityGroups]);
  const results = groups.filter(({community, people}) =>
    matches(query, [communityName(community), community.address, ...people.flatMap(p => [name(p.contact), p.role])]));
  return (
    <>
      <div className="px-4 py-3 border-b border-ios-gray-200">
        <input type="search" className={field} value={query} aria-label="Search communities" placeholder="Find a community, person or role"
          onChange={e => setQuery(e.target.value)} />
        <div className="flex justify-between items-center mt-2 gap-2">
          <span className="text-xs text-ios-gray-600">{results.length} of {groups.length} communities</span>
          <button className={action} onClick={create}>+ New community</button>
        </div>
      </div>
      <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-ios-gray-200">
        {results.map(({community, people, lead}) => (
          <li key={community.id}>
            <button className="w-full flex gap-3 px-4 py-4 text-left items-center hover:bg-teal-50"
              onClick={() => select(community.id)}>
              <span className="min-w-0 flex-1">
                <strong className="block font-semibold">{communityName(community)}</strong>
                {community.address && <span className="block text-xs text-ios-gray-600 mt-1">{community.address}</span>}
                <span className="block text-xs text-ios-gray-600 mt-1">
                  {people.length} {people.length === 1 ? 'contact' : 'contacts'} · {lead ? 'Move Day · ' + name(lead.contact) : 'No coordinator selected'}
                </span>
              </span>
              <span aria-hidden="true" className="text-xl text-teal-700">›</span>
            </button>
          </li>
        ))}
        {!results.length && <li className="px-6 py-10 text-center text-sm text-ios-gray-600">
          {query ? 'No matching communities.' : 'Add a community to start grouping its contacts.'}
        </li>}
      </ul>
    </>
  );
}

export function CommunityDirectory({ initialId, close }: { initialId?: string; close: () => void }) {
  const { state, saveCommunityGroup } = useApp();
  const { crmContacts, communityGroups } = state;
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(initialId);
  const [edit, setEdit] = useState<CrmContact | 'new' | null>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [pending, setPending] = useState<{ base?: CommunityGroup; value: CommunityGroup }>();
  const [showHistory, setShowHistory] = useState(false);
  const [notice, setNotice] = useState('');
  const community = crmContacts.find(c => c.id === id);
  const current = communityGroups.find(g => g.id === id);
  const group = pending?.value ?? current ?? emptyGroup(id ?? '');
  const dirty = !!pending;
  const stale = dirty && !equal(pending?.base, current);
  useBeforeUnload(dirty);
  const members = community ? communityMembers(community, crmContacts, group) : [];
  const coordinator = members.find(p => p.coordinator)?.contact;
  const blocked = new Set(state.crmRelationships.filter(r => r.status === 'Do not contact').map(r => r.id));
  const available = search === null ? [] : crmContacts.filter(c =>
    !members.some(p => p.contact.id === c.id) && matches(search, [name(c), c.company, c.contactType, details(c)]));
  const types = state.lists.find(l => l.id === 'crm-contact-type')?.items ?? [];
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function update(value: CommunityGroup) {
    const base = pending ? pending.base : current;
    setPending(equal(value, base ?? emptyGroup(value.id)) ? undefined : { base, value });
    setNotice('');
  }
  function leave(back = false) {
    if (dirty && !window.confirm('Discard unsaved changes to this group?')) return;
    if (!back) return close();
    setPending(undefined);
    setNotice('');
    setSearch(null);
    setShowHistory(false);
    setId(undefined);
  }
  function save() {
    if (!dirty || stale || !saveCommunityGroup({ ...group, moveRules: cleanMoveRules(group.moveRules) }, pending?.base)) return false;
    setNotice('Group saved.');
    setPending(undefined);
    setSearch(null);
    return true;
  }
  function editContact(contact: CrmContact) {
    // The contact editor can delete a CRM record and its group memberships.
    if (dirty && (stale || !window.confirm('Save group changes before editing this CRM contact?') || !save())) return;
    setEdit(contact);
  }

  return (
    <dialog ref={dialog} aria-labelledby="community-title" onCancel={e => {
      if (e.target === dialog.current) { e.preventDefault(); leave(); }
    }} className="fixed inset-0 ml-auto mr-0 my-0 h-[100dvh] max-h-none w-full max-w-xl overflow-hidden p-0 shadow-2xl backdrop:bg-teal-950/35 text-teal-950 [overflow-wrap:anywhere]">
      <div className="flex h-full flex-col">
        <header className="px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-3 border-b border-ios-gray-200">
          <div className="flex items-center justify-between gap-2">
            {id ? <button className="text-teal-700 text-sm font-semibold min-h-11" onClick={() => leave(true)}>← Communities</button> :
              <h2 id="community-title" className="text-2xl font-semibold">Communities</h2>}
            <button className="rounded-full size-11 text-xl bg-ios-gray-100" onClick={() => leave()} aria-label="Close communities">×</button>
          </div>
          {id && <h2 id="community-title" className="text-xl font-semibold">{community ? communityName(community) : 'Community unavailable'}</h2>}
        </header>
        {!id ? <Groups select={setId} create={() => setEdit('new')} /> : !community ?
          <p className="p-4 text-sm">This community is no longer in the CRM.</p> : !isCommunity(community) ?
          <div className="p-4 text-sm">
            <p className="mb-3">Set this CRM contact’s type to Community to manage its contacts.</p>
            <button className={action} onClick={() => setEdit(community)}>Edit contact</button>
          </div> : <>
          <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="flex gap-2 items-center px-4 py-2 justify-between text-sm">
              {community.address ? <a href={'https://maps.apple.com/?q=' + encodeURIComponent(community.address)}
                target="_blank" rel="noreferrer" className="py-2 text-teal-700 underline">{community.address}</a> :
                <span className="text-ios-gray-600">No address saved</span>}
              <button className={action + ' shrink-0'} disabled={stale} onClick={() => editContact(community)}>Edit address</button>
            </div>
            <details className="border-y border-ios-gray-200 px-4">
              <summary className="py-3 text-sm font-semibold text-teal-800 cursor-pointer">Move requirements
                <span className="font-normal"> · {Object.keys(cleanMoveRules(group.moveRules) ?? {}).length} of 4</span>
              </summary>
              <p className="text-xs text-ios-gray-600">These instructions appear in Move Day for every project here. Save changes with Save group.</p>
              <div className="space-y-3 py-3">
                {ruleKeys.map(k => <label key={k} className="block text-sm font-medium">
                  {ruleFields[k].label}
                  <textarea className={field + ' mt-1'} rows={2} value={group.moveRules?.[k] ?? ''} placeholder={ruleFields[k].example}
                    onChange={e => update({ ...group, moveRules: { ...group.moveRules, [k]: e.target.value } })} />
                </label>)}
              </div>
            </details>
            <details className="border-b border-ios-gray-200 px-4" open={showHistory}
              onToggle={e => setShowHistory(e.currentTarget.open)}>
              <summary className="py-3 text-sm font-semibold text-teal-800 cursor-pointer">Upcoming moves &amp; project history</summary>
              {showHistory && <div className="pb-3"><ProjectHistory contact={community} beforeOpen={() =>
                !dirty || (!stale && window.confirm('Save group changes before opening a project?') && save())} /></div>}
            </details>
            <section className="bg-teal-50 px-4 py-4">
              <label className="block text-sm font-semibold">Move Day coordinator
                <select className={field + ' mt-2'} value={coordinator?.id ?? ''}
                  onChange={e => update({ ...group, coordinatorId: e.target.value || undefined })}>
                  <option value="">No coordinator selected</option>
                  {members.map(({ contact, role }) => <option key={contact.id} value={contact.id} disabled={blocked.has(contact.id)}>
                    {name(contact)}{role && ' · ' + role}{blocked.has(contact.id) && ' · Do not contact'}
                  </option>)}
                </select>
              </label>
              <p className="text-xs mt-2 text-teal-800">
                {coordinator ? blocked.has(coordinator.id) ? 'This person is marked Do not contact. Choose a different coordinator.' :
                  details(coordinator) || 'No phone or email saved. Edit the contact to add one.' :
                  'Choose the main contact for moves to this community.'}
              </p>
            </section>
            <div className="px-4 py-4">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <h3 className="font-semibold">Contacts ({members.length})</h3>
                <div className="flex items-center gap-2">
                  <button className={action} aria-expanded={search !== null} onClick={() => setSearch(search === null ? '' : null)}>Add existing</button>
                  <button className={action} onClick={() => setEdit('new')}>New contact</button>
                </div>
              </div>
              <p className="text-xs text-ios-gray-600 mt-2">Choose a role or type your own. Roles apply to this community only.</p>
              {search !== null && <section className="bg-ios-gray-100 p-2 mt-3 rounded-xl">
                <input className={field} type="search" autoFocus aria-label="Find existing contact" placeholder="Find a CRM contact"
                  value={search} onChange={e => setSearch(e.target.value)} />
                <div className="max-h-48 overflow-y-auto divide-y divide-ios-gray-200">
                  {available.map(c => <button key={c.id} className="block w-full px-2 py-3 text-sm text-left hover:bg-white"
                    onClick={() => { update(setMembership(group, c.id, c.contactType || '')); setSearch(null); }}>
                    <strong className="font-medium">{contactSummary(c)}</strong>
                    <span className="block text-xs text-ios-gray-600">{[c.contactType, details(c)].filter(Boolean).join(' · ')}</span>
                  </button>)}
                  {!available.length && <p className="text-sm p-3">No other matching contacts.</p>}
                </div>
              </section>}
              <datalist id="community-roles">{roles.map(role => <option key={role} value={role} />)}</datalist>
              <ul className="divide-y divide-ios-gray-200 mt-1">
                {members.map(({contact, role, coordinator: selected}) => (
                  <li key={contact.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-2">
                      <span className="text-[15px] font-semibold">{name(contact)}</span>
                      {blocked.has(contact.id) && <span className="text-rose-800 text-xs font-medium">Do not contact</span>}
                      {selected && <span className="text-teal-800 bg-teal-50 rounded px-2 text-xs py-1 font-medium">Move Day</span>}
                    </div>
                    <p className="text-xs text-ios-gray-600 mt-1">{[contact.id === id ? 'Community record' : contact.company !== communityName(community) && contact.company,
                      details(contact)].filter(Boolean).join(' · ')}</p>
                    <div className="mt-2 flex gap-2 flex-wrap items-center">
                      <input className={field + ' flex-1 min-w-[8rem]'} list="community-roles" maxLength={100}
                        value={group.members.find(m => m.contactId === contact.id)?.role ?? role}
                        placeholder="Role" aria-label={'Role for ' + name(contact)}
                        onChange={e => update(setMembership(group, contact.id, e.target.value))} />
                      <button className="text-teal-700 text-sm font-semibold min-h-11 disabled:opacity-50" aria-label={'Edit ' + name(contact)}
                        disabled={stale} onClick={() => editContact(contact)}>Edit</button>
                      {contact.id !== id && <button className="text-rose-700 text-sm min-h-11" aria-label={'Remove ' + name(contact) + ' from group'}
                        onClick={() => { update(setMembership(group, contact.id, null)); setNotice('Removed from this group. The CRM contact is kept.'); }}>Remove</button>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <footer className="border-t border-ios-gray-200 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
            {stale && <p role="alert" className="text-sm text-amber-900 mb-2">This group changed elsewhere. Reset to review its latest contacts.</p>}
            {notice && <p role="status" className="mb-2 text-xs text-teal-800">{notice}</p>}
            <div className="flex justify-end items-center gap-2">
              {dirty && <button className={action} onClick={() => { setPending(undefined); setNotice(''); }}>Reset</button>}
              <button className={primary} disabled={!dirty || stale} onClick={save}>Save group</button>
            </div>
          </footer>
        </>}
      </div>
      {edit && <CrmContactEditor original={edit === 'new' ? null : edit}
        initialType={community ? '' : 'Community'} types={types} company={community ? communityName(community) : ''}
        onSaved={newId => {
          if (edit !== 'new') return;
          if (!community) setId(newId);
          else update(setMembership(group, newId, ''));
        }} onClose={() => setEdit(null)} onDeleted={() => {
          setNotice('');
          if (edit !== 'new' && edit.id === id) leave(true);
        }} />}
    </dialog>
  );
}
