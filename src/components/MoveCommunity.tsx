import { useState } from 'react';
import { useApp } from '../store/AppContext';
import { communityMembers, communityName, projectCommunity } from '../lib/communities';
import { phoneHref } from '../lib/projectLogistics';
import { MoveRequirements } from './MoveRequirements';
import { CommunityDirectory } from './CommunityDirectory';
import type { Project } from '../types';

type Member = ReturnType<typeof communityMembers>[number];
const button = 'inline-flex items-center justify-center rounded-xl min-h-11 max-w-full px-3 text-[13px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100';

function Person({ member, blocked }: { member: Member; blocked: boolean }) {
  const { contact, role } = member;
  const phone = contact.cellPhone?.trim();
  const office = contact.workPhone?.trim();
  const email = contact.email?.trim();
  const name = contact.name?.trim() || contact.company;
  const numbers = [{ label: 'Cell', number: phone }, { label: 'Work', number: office }]
    .filter(p => p.number && (p.label === 'Cell' || !phoneHref(phone) || phoneHref(phone) !== phoneHref(p.number)));
  return (
    <div className="space-y-1.5">
      <p className="font-semibold">{name}</p>
      <p className="text-sm text-ios-gray-600">{role}</p>
      {blocked ? <p className="text-sm text-rose-700">Do not contact</p> :
        <div className="flex gap-1.5 flex-wrap">
          {numbers.map(n => {
            const href = phoneHref(n.number);
            return href ? <a className={button} key={n.label} href={href}
              aria-label={'Call ' + name + ' ' + n.label + ' ' + n.number}>{n.label} · {n.number}</a> :
              <span key={n.label} className="text-sm">{n.label} · {n.number}</span>;
          })}
          {email && <a className={button} href={'mailto:' + encodeURIComponent(email).replace('%40','@')}>{email}</a>}
          {!email && !numbers.length && <p className="text-xs text-amber-800">No phone or email saved.</p>}
        </div>}
    </div>
  );
}

export function MoveCommunity({ project }: { project: Project }) {
  const { state } = useApp();
  const [editing, setEditing] = useState(false);
  const community = projectCommunity(project.inputs, state.crmContacts);
  if (!community || state.access.level === 'team') return null;
  const group = state.communityGroups.find(g => g.id === community.id);
  const people = communityMembers(community, state.crmContacts, group);
  const lead = people.find(p => p.coordinator);
  const others = people.filter(p => !p.coordinator);
  const blocked = new Set(state.crmRelationships.filter(r => r.status === 'Do not contact').map(r => r.id));
  const admin = state.access.level === 'admin';
  return (
    <section className="rounded-2xl bg-white border border-ios-gray-200 px-4 pt-3 pb-1 [overflow-wrap:anywhere]" aria-label="Community coordination">
      <div className="flex flex-wrap gap-x-3 items-center justify-between">
        <h2 className="text-[13px] text-teal-700 font-semibold">Move Day coordinator · {communityName(community)}</h2>
        {admin && <button type="button" className="text-[13px] text-teal-800 font-semibold min-h-11" onClick={() => setEditing(true)}>
          {lead ? 'Manage contacts' : 'Choose coordinator'}
        </button>}
      </div>
      {lead ? <Person member={lead} blocked={blocked.has(lead.contact.id)} /> :
        <p className="text-sm text-ios-gray-600 py-1">No coordinator selected.</p>}
      {!!others.length && <details className="mt-1">
        <summary className="text-teal-800 cursor-pointer min-h-11 py-3 text-[13px] font-semibold underline underline-offset-2">
          Additional contacts ({others.length})
        </summary>
        <ul className="divide-y divide-ios-gray-200 border-t border-ios-gray-200">
          {others.map(m => <li key={m.contact.id} className="py-3"><Person member={m} blocked={blocked.has(m.contact.id)} /></li>)}
        </ul>
      </details>}
      <MoveRequirements rules={group?.moveRules} />
      {admin && editing && <CommunityDirectory initialId={community.id} close={() => setEditing(false)} />}
    </section>
  );
}
