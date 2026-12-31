import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addDays, parseISO } from 'date-fns';
import { OutreachDialog } from './OutreachDialog';
import { useApp, useBeforeUnload } from '../store/AppContext';
import type { CrmActivity, CrmContact, CrmRelationship } from '../types';
import { supabase } from '../lib/supabase';
import { communityMembers, communityName, communityRecords, isCommunity } from '../lib/communities';
import { communityRoster, contactSummary } from '../lib/contacts';
import { type CompletedClient, moveDateLabel } from '../lib/completedProjects';
import { toISODate } from '../lib/dateUtils';
import {
  activityKinds, completeFollowUp, contactHistory, createRelationship, dayLabel, followUpTiming,
  lastInteraction, possibleMatches, relatedProjects, stages, validDate,
} from '../lib/crmRelationships';

const field = 'block min-h-[44px] w-full min-w-0 rounded-lg border border-ios-gray-300 bg-white px-2 py-2 text-base font-normal text-teal-950 mt-1 focus:outline-teal-700';
const primary = 'min-h-[44px] px-3 text-sm text-white rounded-lg bg-teal-700 font-semibold disabled:opacity-50 hover:bg-teal-800';
const secondary = 'min-h-[44px] px-3 text-sm text-teal-800 rounded-lg font-semibold bg-teal-50 hover:bg-teal-100';
const link = 'min-h-[44px] inline-flex items-center text-teal-700 font-semibold hover:underline text-sm';
type Edit = 'activity' | 'follow-up' | CrmActivity;
const tabs = ['Activity', 'Projects', 'Details'] as const;

function RelationshipForm({ mode, contact, today, close }: {
  mode: Edit; contact: CrmContact; today: string; close: () => void;
}) {
  const { state, saveCrmRelationship } = useApp();
  const latest = state.crmRelationships.find(row => row.id === contact.id);
  const [original] = useState(latest);
  const row = original ?? createRelationship(contact.id);
  const followUp = mode === 'follow-up';
  const editing = typeof mode !== 'string';
  const [date, setDate] = useState(followUp ? row.followUpDate : editing ? mode.date : today);
  const [kind, setKind] = useState<CrmActivity['kind']>(editing ? mode.kind : row.status === 'Do not contact' ? 'Note' : 'Call');
  const [note, setNote] = useState(followUp ? row.followUpNote : editing ? mode.note : '');
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const changed = original?.updatedAt !== latest?.updatedAt;
  useEffect(() => { input.current?.focus(); }, []);

  function submit() {
    if (!validDate(date) || (!followUp && date > today)) {
      return setError(followUp ? 'Choose a follow-up date.' : 'Choose today or an earlier date.');
    }
    const text = note.trim();
    if (!text) return setError(followUp ? 'Add a reason for the follow-up.' : 'Add a note about this activity.');
    let next: CrmRelationship;
    if (followUp) {
      if (row.status === 'Do not contact') return setError('Do not contact is set.');
      next = { ...row, followUpDate: date, followUpNote: text };
    } else {
      const activity = { ...(editing ? mode : {}), id: editing ? mode.id : crypto.randomUUID(), date, kind, note: text };
      const current = complete ? completeFollowUp(row, today) : row;
      next = {
        ...current,
        activities: editing ? row.activities.map(a => a.id === mode.id ? activity : a) : [activity, ...current.activities],
      };
    }
    if (saveCrmRelationship(next, original)) close();
  }
  return (
    <form onSubmit={e => { e.preventDefault(); submit(); }} className="p-4 rounded-xl border border-teal-200 bg-teal-50/40 space-y-3 text-sm font-medium">
      <h3 className="font-semibold text-lg">{followUp ? row.followUpDate ? 'Reschedule follow-up' : 'Set follow-up' : editing ? 'Edit activity' : 'Log activity'}</h3>
      {changed && <p role="alert" className="text-amber-900">Another device changed this record. Copy your notes before canceling and reopening the form.</p>}
      {!followUp && <label className="block">Activity type
        <select aria-label="Activity type" value={kind} onChange={e => setKind(e.target.value as CrmActivity['kind'])} className={field}>
          {activityKinds.map(k => <option key={k}>{k}</option>)}
        </select>
      </label>}
      <label className="block">{followUp ? 'Follow-up date' : 'Activity date'}
        <input type="date" className={field + ' appearance-none'} value={date} max={followUp ? undefined : today}
          onChange={e => setDate(e.target.value)} required />
      </label>
      {followUp && <div className="flex flex-wrap gap-1.5">
        {[[1, 'Tomorrow'], [7, 'In a week'], [30, 'In 30 days']].map(([n, label]) =>
          <button key={n} type="button" className="min-h-[36px] rounded-lg border border-teal-200 bg-white px-2 text-xs font-semibold text-teal-800"
            onClick={() => setDate(toISODate(addDays(parseISO(today), Number(n))))}>{label}</button>)}
      </div>}
      <label className="block">{followUp ? 'Reason' : 'Activity note'}
        <textarea required rows={3} className={field} value={note} onChange={e => { setNote(e.target.value); setError(''); }} ref={input} />
      </label>
      {!editing && !followUp && row.followUpDate && <label className="flex items-start gap-2 py-2">
        <input className="size-5 accent-teal-700 shrink-0" type="checkbox" checked={complete} onChange={e => setComplete(e.target.checked)} />
        <span>Complete follow-up due {dayLabel(row.followUpDate)}<br /><span className="text-ios-gray-600 break-words">{row.followUpNote}</span></span>
      </label>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-2 justify-end">
        {editing && <button type="button" className="min-h-[44px] mr-auto text-red-700" disabled={changed} onClick={() => {
          if (window.confirm('Remove this activity from the contact’s history?') &&
            saveCrmRelationship({ ...row, activities: row.activities.filter(a => a.id !== mode.id) }, original)) close();
        }}>Remove</button>}
        <button type="button" onClick={close} className={link}>Cancel</button>
        <button type="submit" disabled={changed} className={primary}>{followUp ? 'Save follow-up' : 'Save activity'}</button>
      </div>
    </form>
  );
}

function Actions({ row, today, onEdit, onSave }: {
  row: CrmRelationship; today: string; onEdit: (mode: Edit) => void; onSave: (r: CrmRelationship) => void;
}) {
  const blocked = row.status === 'Do not contact';
  const due = followUpTiming(row.followUpDate, today);
  const sorted = [...row.activities].sort((a,b) => b.date.localeCompare(a.date));
  const last = lastInteraction(row);
  return (
    <>
      <label className="block text-sm font-medium">Relationship
        <select aria-label="Relationship" className={field} value={row.status} onChange={e => {
          const status = e.target.value;
          if (status === 'Do not contact' && row.followUpDate) {
            if (!window.confirm('Set Do not contact and cancel the current follow-up? The reason will stay in activity history.')) return;
            const activity: CrmActivity = { id: crypto.randomUUID(), kind: 'Note', date: today,
              note: 'Do not contact · Canceled follow-up for ' + dayLabel(row.followUpDate) + ' · ' + row.followUpNote };
            onSave({ ...row, status, followUpDate: '', followUpNote: '', activities: [activity, ...row.activities] });
          } else onSave({ ...row, status });
        }}>
          <option value="">Unset</option>
          {row.status && !stages.includes(row.status) && <option>{row.status}</option>}
          {stages.map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
      {!blocked && (due ?
        <div className={'px-4 py-3 rounded-xl text-sm border ' + (due === 'overdue' ? 'bg-amber-50 border-amber-200 text-amber-950' : 'bg-teal-50 border-teal-100')}>
          <p className="font-semibold">{due === 'today' ? 'Follow-up due today' : due === 'overdue' ? 'Overdue follow-up' : 'Next follow-up'} · {dayLabel(row.followUpDate)}</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{row.followUpNote}</p>
          <div className="flex flex-wrap mt-2 gap-3">
            <button className={primary} onClick={() => onSave(completeFollowUp(row, today))}>Mark complete</button>
            <button className={link} onClick={() => onEdit('follow-up')}>Reschedule</button>
          </div>
        </div> :
        <button className={secondary + ' w-full'} onClick={() => onEdit('follow-up')}>+ Set follow-up</button>)}
      <section className="pt-4 border-t border-ios-gray-200">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="font-semibold">Activity history</h3>
            <p className="mt-1 text-xs text-ios-gray-600">{last ? 'Last contact · ' + dayLabel(last) : 'No contact logged'}</p>
          </div>
          <button className={primary + ' shrink-0'} onClick={() => onEdit('activity')}>Log activity</button>
        </div>
        {!sorted.length ? <p className="text-sm text-ios-gray-600">Log calls, emails, visits, meetings or notes for this contact.</p> :
          <ol className="divide-y divide-ios-gray-200">
            {sorted.map(a => <li key={a.id} className="pb-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-sm">{a.kind}</span>
                <span className="text-ios-gray-600">{dayLabel(a.date)}</span>
                <button aria-label={'Edit ' + a.kind + ' on ' + a.date} className={link + ' ml-auto px-1'} onClick={() => onEdit(a)}>Edit</button>
              </div>
              <p className="text-sm text-slate-700 whitespace-pre-wrap break-words">{a.note}</p>
            </li>)}
          </ol>}
      </section>
    </>
  );
}

function ProjectHistory({ contact }: { contact: CrmContact }) {
  const { state, dispatch } = useApp();
  const [history, setHistory] = useState<CompletedClient[]>([]);
  const [status, setStatus] = useState(supabase ? 'loading' : 'ready');
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    supabase.from('completed_clients')
      .select('id, project_id, crm_id, first_name, last_name, nickname, community, room, move_date, month_day, move_type')
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (data) setHistory(data.map(h => ({ ...h, contacts: [], notes: '', pets: '' })));
        setStatus(error ? 'unavailable' : 'ready');
      });
    return () => controller.abort();
  }, []);
  const { active, archived, roles } = contactHistory(contact, state.projects, state.crmContacts, history);
  function assignments(projectId: string) {
    return roles.get(projectId)?.map(role => (
      <span key={role} className="block mt-1 text-xs text-teal-800 font-medium break-words">{role}</span>
    ));
  }
  function open(id: string) {
    const project = state.projects.find(p => p.id === id);
    if (!project) return;
    dispatch({ type: 'SET_ACTIVE_PROJECT', id });
    dispatch({ type: 'SET_ACTIVE_TAB', tab: project.schedule ? 'plan' : 'inputs' });
  }
  return (
    <div className="text-sm">
      {status === 'loading' && <p role="status">Checking Completed Projects…</p>}
      {status === 'unavailable' && <p className="text-amber-900 mb-2">Completed Projects is unavailable. Showing the projects on this device.</p>}
      <h3 className="text-base font-semibold">Current projects ({active.length})</h3>
      {active.map(({project:p,dates}) => <button key={p.id} className="w-full text-left py-3 border-b border-ios-gray-200 hover:bg-teal-50" onClick={() => open(p.id)}>
        <span className="font-semibold break-words">{p.inputs.clientName || p.inputs.projectName} →</span>
        {assignments(p.id)}
        <span className="block text-ios-gray-600 mt-1 text-xs">{p.inputs.status === 'draft' ? 'Draft · ' : ''}
          {dates.length ? dates.map(dayLabel).join(', ') : p.inputs.targetMoveDate ? 'Target · ' + dayLabel(p.inputs.targetMoveDate) : 'No date yet'}</span>
      </button>)}
      <h3 className="mt-5 text-base font-semibold">Completed moves ({archived.length})</h3>
      {archived.map(m => <button key={m.id} disabled={!m.projectId}
        className="w-full text-left py-3 border-b border-ios-gray-200 enabled:hover:bg-teal-50" onClick={() => m.projectId && open(m.projectId)}>
        <span className="font-semibold break-words">{m.name}{m.projectId && ' →'}</span>
        {m.projectId && assignments(m.projectId)}
        <span className="block text-ios-gray-600 mt-1 text-xs">{[moveDateLabel(m), m.room && 'Room ' + m.room, m.moveType].filter(Boolean).join(' · ')}</span>
      </button>)}
      {!active.length && !archived.length && status !== 'loading' && <p className="mt-2 text-ios-gray-600">No linked projects yet.</p>}
    </div>
  );
}

export function CrmContactProfile({ contact, today, edit, close, open }: {
  contact: CrmContact; today: string; edit: () => void; close: () => void; open: (contact: CrmContact) => void;
}) {
  const { state, saveCrmRelationship } = useApp();
  const original = state.crmRelationships.find(row => row.id === contact.id);
  const row = original ?? createRelationship(contact.id);
  const [tab, setTab] = useState<typeof tabs[number]>('Activity');
  const [mode, setMode] = useState<Edit | null>(null);
  const [outreach, setOutreach] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useBeforeUnload(!!mode);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const trigger = document.activeElement;
    modal.showModal();
    return () => {
      modal.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  const matches = possibleMatches(contact, state.crmContacts);
  const memberships = communityRecords(state.crmContacts).flatMap(office => {
    const group = state.communityGroups.find(g => g.id === office.id);
    const people = communityMembers(office, state.crmContacts, group);
    const self = people.find(m => m.contact.id === contact.id);
    return self ? [{ office, self, people }] : [];
  });
  const roster = memberships.length || isCommunity(contact) ? [] :
    communityRoster(state.crmContacts, contact.company || contact.name).filter(c => c.id !== contact.id);
  const linked = relatedProjects(contact, state.projects);
  const blocked = row.status === 'Do not contact';
  function exit() {
    if (mode) {
      if (window.confirm('Discard the unsaved entry?')) setMode(null);
    } else close();
  }
  return (
    <dialog ref={dialog} aria-labelledby="profile-name" onCancel={e => { if (e.target === dialog.current) { e.preventDefault(); exit(); } }}
      onClick={e => { if (e.target === dialog.current) exit(); }}
      className="fixed inset-0 ml-auto mr-0 my-0 h-[100dvh] max-h-none w-full max-w-xl overflow-hidden p-0 shadow-2xl backdrop:bg-teal-950/35 text-teal-900">
      <div className="flex flex-col h-full">
        <header className="px-4 sm:px-5 border-b border-ios-gray-200 pt-[calc(env(safe-area-inset-top)+8px)]">
          <div className="flex items-center gap-3">
            <span className="text-sm text-ios-gray-600 flex-1 truncate">{contact.contactType || 'Contact'}</span>
            {!mode && <button className={link} onClick={edit}>Edit contact</button>}
            <button aria-label="Close contact" className="size-10 rounded-full bg-ios-gray-100 text-xl" onClick={exit}>×</button>
          </div>
          <h2 id="profile-name" className="text-2xl mt-1 font-semibold break-words line-clamp-2">{contact.name || contact.company}</h2>
          {contact.name && contact.company && <p className="text-sm text-ios-gray-600 line-clamp-1">{contact.company}</p>}
          {blocked && <p role="status" className="my-2 py-2 px-3 text-sm font-semibold text-red-800 bg-red-50 rounded-lg">Do not contact · Outreach and reminders are disabled</p>}
          {!mode && <>
            {!blocked && <div className="flex flex-wrap gap-x-5">
              <button className={link} onClick={() => setOutreach(true)}>Draft message</button>
              {contact.cellPhone && <a className={link} href={'tel:' + contact.cellPhone.replace(/[^0-9+,#*]/g,'')}>Call cell</a>}
              {contact.workPhone && <a className={link} href={'tel:' + contact.workPhone.replace(/[^0-9+,#*]/g,'')}>Call work</a>}
              {contact.email && <a className={link} href={'mailto:' + encodeURIComponent(contact.email).replace(/%40/g, '@')}>Email</a>}
              {contact.address && <a className={link} href={'https://maps.apple.com/?q=' + encodeURIComponent(contact.address)} target="_blank" rel="noreferrer">Map</a>}
            </div>}
            <div className="flex gap-4 mt-1 items-end">
              {tabs.map(t => <button key={t} className={'min-h-[44px] border-b-2 px-1 text-sm font-semibold ' +
                (tab === t ? 'border-teal-700 text-teal-800' : 'border-transparent text-ios-gray-600')}
                onClick={() => setTab(t)} aria-pressed={tab===t}>
                {t}{t==='Projects' && ' (' + linked.length + ')'}{t === 'Details' && !!matches.length && <span className="text-amber-800"> · {matches.length}</span>}
              </button>)}
            </div>
          </>}
        </header>
        <div key={mode ? 'form' : tab} className="overflow-y-auto flex-1 min-h-0 p-4 sm:p-5 space-y-4 pb-[calc(env(safe-area-inset-bottom)+24px)]">
          {mode ? <RelationshipForm mode={mode} contact={contact} today={today} close={() => setMode(null)} /> :
            tab === 'Activity' ? <Actions row={row} today={today} onEdit={setMode} onSave={next => saveCrmRelationship(next, original)} /> :
            tab === 'Projects' ? <ProjectHistory contact={contact} /> :
            <>
              {!!matches.length && <section className="p-3 rounded-xl bg-amber-50 text-amber-900 text-sm">
                <h3 className="font-semibold">Possible duplicates</h3>
                <p className="mt-1">A shared office number may belong to several contacts. Review each match before making changes.</p>
                {matches.map(({ contact: match, field }) => <button className={link + ' text-left block w-full break-words'} key={match.id}
                  onClick={() => open(match)}>{contactSummary(match)} · {field} →</button>)}
              </section>}
              <dl className="space-y-3">
                {Object.entries({
                  'Contact name': contact.name, Company: contact.company, 'Work phone': contact.workPhone, 'Cell phone': contact.cellPhone,
                  Email: contact.email, Address: contact.address, Service: contact.serviceDescription, Notes: contact.notes,
                }).filter(([,value]) => value).map(([key,value]) => (
                  <div key={key}><dt className="text-xs font-semibold text-ios-gray-600">{key}</dt>
                    <dd className="mt-1 whitespace-pre-wrap text-sm break-words">{value}</dd></div>
                ))}
              </dl>
              {memberships.map(({ office, self, people }) => (
                <section key={office.id} className="pt-3 border-t border-ios-gray-200">
                  <h3 className="font-semibold">{communityName(office)}</h3>
                  <p className="text-sm mt-1 text-teal-800">{self.role}{self.coordinator && ' · Move Day coordinator'}</p>
                  {people.filter(m => m.contact.id !== contact.id).map(m =>
                    <button type="button" key={m.contact.id} onClick={() => open(m.contact)}
                      className={link + ' text-left w-full break-words'}>
                      {[m.contact.name || m.contact.company, m.role, m.coordinator && 'Move Day coordinator'].filter(Boolean).join(' · ')} →
                    </button>)}
                </section>
              ))}
              {!!roster.length && <section className="pt-3 border-t border-ios-gray-200">
                <h3 className="font-semibold">At the same company</h3>
                {roster.map(c => <button key={c.id} onClick={() => open(c)}
                  className={link + ' text-left w-full break-words'}>{[c.name || c.company, c.contactType].filter(Boolean).join(' · ')} →</button>)}
              </section>}
            </>}
        </div>
      </div>
      {outreach && <OutreachDialog template="crm" contact={contact} onClose={() => setOutreach(false)} />}
    </dialog>
  );
}
