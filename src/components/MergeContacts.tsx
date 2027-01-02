import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import type { CrmContact } from '../types';
import { contactSummary } from '../lib/contacts';
import { communityName, isCommunity, ruleFields, ruleKeys } from '../lib/communities';
import { prepareMerge, type MergeSource } from '../lib/crmMerge';
import { dayLabel } from '../lib/crmRelationships';
import { equal } from '../lib/sameStoredValue';
import { loadCrmContacts, storeLocalCrmMerge } from '../lib/storage';
import { supabase } from '../lib/supabase';
import { getSyncState, isAdopted, sync } from '../lib/sync/engine';
import { getBaseline, readOutbox } from '../lib/sync/outbox';
import { useSync } from '../lib/sync/useSync';

const secondary = 'min-h-11 text-teal-800 font-semibold hover:underline disabled:opacity-50';
const name = (c: CrmContact) => c.name || c.company || 'Unnamed contact';

function Summary({contact}: {contact: CrmContact}) {
  return <div className="min-w-0 text-sm">
    <strong className="font-semibold">{name(contact)}</strong>
    <p className="text-xs text-ios-gray-600">{[contact.contactType, contact.name && contact.company, contact.workPhone,
      contact.cellPhone, contact.email, contact.address, contact.serviceDescription].filter(Boolean).join(' · ')}</p>
    {contact.notes && <p className="mt-1 whitespace-pre-wrap">{contact.notes}</p>}
  </div>;
}

function Review({source, first, second, today, close, complete, busy, setBusy}: {
  source: MergeSource; first: CrmContact; second: CrmContact; today: string; close: () => void;
  complete: (contact: CrmContact) => void; busy: boolean; setBusy: (v: boolean) => void;
}) {
  const {state, dispatch} = useApp();
  const [keep, setKeep] = useState(first);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [now] = useState(() => new Date().toISOString());
  const connection = useSync();
  const other = keep.id === first.id ? second : first;
  const {review, next} = useMemo(() => prepareMerge(source, keep.id, other.id, today, now),
    [source, keep.id, other.id, today, now]);
  const {history, contact} = review;
  const [versions] = useState(() => new Map(source.communityGroups.map(g =>
    [g.id, getBaseline('appSettings', 'community_group/' + g.id)])));
  const stale = !equal(source.crmContacts, state.crmContacts) || !equal(source.crmRelationships, state.crmRelationships)
    || !equal(source.projects, state.projects) || !equal(source.communityGroups, state.communityGroups);
  const waiting = !!supabase && (connection.phase !== 'idle' || !!connection.pending || !isAdopted());
  const rules = next.communityGroups.find(g => g.id === keep.id)?.moveRules;
  const changedProjects = new Set(review.projects.map(p => p.id));
  const changedOffices = new Set(review.groups.map(g => g.id));
  const inFlight = useRef(false);

  async function commit() {
    if (inFlight.current || stale || waiting || !confirmed || state.access.level !== 'admin') return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    let accepted = false;
    try {
      if (supabase) {
        if (getSyncState().phase !== 'idle' || readOutbox().length) {
          throw new Error('Finish syncing before merging.');
        }
        const groups = review.groups.map(g => ({ ...g, version: versions.get(g.id) }));
        const result = await supabase.rpc('merge_crm_contacts', { review: { ...review, groups } });
        if (result.error) throw new Error('Could not confirm the merge. Sync and review both records before trying again.');
        accepted = true;
        await sync();
        if (getSyncState().phase !== 'idle' || loadCrmContacts().some(c => c.id === other.id)) {
          throw new Error('Waiting for sync.');
        }
      } else {
        storeLocalCrmMerge(source, next);
        dispatch({type:'LOAD_STATE', state: next});
      }
      if (state.crmCommunityId === other.id || state.crmContactId === other.id) {
        dispatch({type:'SET_ACTIVE_TAB', tab:'crm', crmContactId: keep.id,
          crmCommunityId: state.crmCommunityId === other.id ? keep.id : state.crmCommunityId});
      }
      complete(contact);
    } catch (err) {
      if (accepted) {
        window.alert('The server merged the contacts. Sync again before editing on this device.');
        close();
      } else {
        setError(err instanceof Error ? err.message : 'Could not save the merge. Sync and review again.');
        setConfirmed(false);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <div className="space-y-4">
    <fieldset disabled={busy} className="space-y-2">
      <legend className="font-semibold">Choose the record to keep</legend>
      <p>Missing details will be filled in. Alternate values go in the contact notes.</p>
      {[first, second].map(c => (
        <label key={c.id} className={'flex items-start gap-3 rounded-xl p-3 border cursor-pointer ' +
          (keep.id === c.id ? 'border-teal-600 bg-teal-50' : 'border-ios-gray-200')}>
          <input type="radio" name="keep" checked={keep.id === c.id} className="size-5 shrink-0 accent-teal-700"
            onChange={() => {setKeep(c); setConfirmed(false);}} />
          <Summary contact={c} />
        </label>
      ))}
    </fieldset>
    <section className="space-y-2">
      <h3 className="font-semibold">After merging</h3>
      <Summary contact={contact} />
      <p>{history.activities.length - 1} existing activities saved · {history.status || 'Relationship unset'}</p>
      {history.status === 'Do not contact' && <p className="text-red-800">Outreach stays disabled. Any pending follow-ups will be canceled and recorded in the private history. Choose a new coordinator if needed.</p>}
      {history.followUpDate && <p className="whitespace-pre-wrap">Next follow-up · {dayLabel(history.followUpDate)}<br />{history.followUpNote}</p>}
      {rules && ruleKeys.map(k => rules[k] && <p key={k} className="whitespace-pre-wrap"><strong>{ruleFields[k].label}</strong><br />{rules[k]}</p>)}
      <p>Project and contractor links, community roles and completed client records will follow the kept contact.</p>
      {changedProjects.size > 0 && <details>
        <summary className="cursor-pointer font-medium">Projects to update ({changedProjects.size})</summary>
        <ul className="pl-4 list-disc">{source.projects.filter(p => changedProjects.has(p.id)).map(p =>
          <li key={p.id}>{p.inputs.clientName || p.inputs.projectName}</li>)}</ul>
      </details>}
      {changedOffices.size > 0 && <ul>
        {source.crmContacts.filter(c => changedOffices.has(c.id) && c.id !== other.id).map(c => {
          const id = next.communityGroups.find(g => g.id === c.id)?.coordinatorId;
          const coordinator = next.crmContacts.find(person => person.id === id);
          return <li key={c.id}>{communityName(c)} · {coordinator ? 'Coordinator · ' + name(coordinator) : 'No coordinator'}</li>;
        })}
      </ul>}
    </section>
    {stale && !busy && <p role="alert" className="text-amber-900">Records changed. Close and review the latest information.</p>}
    {waiting && !busy && <p role="status" className="text-amber-900">Sync must finish before merging.
      {connection.phase !== 'syncing' && <button type="button" className={secondary + ' ml-2'} onClick={() => void sync()}>Sync now</button>}</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <label className="flex items-start gap-3 p-3 rounded-xl bg-amber-50 text-amber-950">
      <input type="checkbox" className="size-5 accent-teal-700 shrink-0" checked={confirmed} disabled={busy || stale}
        onChange={e => setConfirmed(e.target.checked)} />
      <span>I confirm these are duplicates. Remove the separate record for <strong>{name(other)}</strong>. This merge cannot be undone here.</span>
    </label>
    <div className="flex justify-end gap-5">
      <button className={secondary} disabled={busy} onClick={close}>Cancel</button>
      <button disabled={busy || stale || waiting || !confirmed} onClick={commit}
        className="min-h-11 rounded-lg px-4 bg-teal-700 text-white font-semibold disabled:opacity-50">{busy ? 'Merging…' : 'Merge contacts'}</button>
    </div>
  </div>;
}

export function MergeContacts({first, initial, today, close, complete}: {
  first: CrmContact; initial?: CrmContact; today: string; close: () => void; complete: (contact: CrmContact) => void;
}) {
  const {state} = useApp();
  const [source] = useState<MergeSource>(() => ({ crmContacts: state.crmContacts, communityGroups: state.communityGroups,
    projects: state.projects, crmRelationships: state.crmRelationships }));
  const [original] = useState(first);
  const [other, setOther] = useState(initial);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const results = query.trim() ? source.crmContacts.filter(c => c.id !== first.id && isCommunity(c) === isCommunity(first)
    && [c.name,c.company,c.email,c.workPhone,c.cellPhone].join(' ').toLowerCase().includes(query.trim().toLowerCase())) : [];
  return <dialog ref={dialog} aria-labelledby="merge-title" onCancel={e => {e.preventDefault(); if (!busy) close();}}
    className="w-[94vw] max-w-lg max-h-[90dvh] p-4 bg-white text-teal-950 text-sm rounded-2xl shadow-xl backdrop:bg-teal-950/35 [overflow-wrap:anywhere]">
    <header className="flex items-center justify-between gap-2 pb-3">
      <h2 id="merge-title" className="font-semibold text-xl">{other ? 'Review merge' : 'Find a duplicate'}</h2>
      <button className="size-11 text-xl shrink-0 rounded-full bg-ios-gray-100" disabled={busy} onClick={close} aria-label="Close merge">×</button>
    </header>
    {other ? <Review source={source} first={original} second={other} today={today} close={close} complete={complete} busy={busy} setBusy={setBusy} /> :
      <>
        <p>Search {isCommunity(first) ? 'communities' : 'contacts'} to merge with {contactSummary(first)}.</p>
        <input type="search" autoFocus className="w-full min-h-11 text-base p-2 border rounded-lg border-ios-gray-300 my-2"
          aria-label="Find a duplicate" placeholder="Name, company, email or phone" value={query} onChange={e => setQuery(e.target.value)} />
        {query.trim() && !results.length && <p>No matching records.</p>}
        {results.map(c => <button key={c.id} className="block w-full text-left py-3 border-b hover:bg-teal-50" onClick={() => setOther(c)}>
          <Summary contact={c} />
        </button>)}
      </>}
  </dialog>;
}
