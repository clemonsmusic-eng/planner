import { useId, useState } from 'react';
import { contractorAfterEdit, contractorConfirmed, suggestedPrimary } from '../lib/projectLogistics';
import { useApp, useBeforeUnload } from '../store/AppContext';
import { contactSummary, emptyContactDetails, resolveContact } from '../lib/contacts';
import type { ContactDetails, ContractorContact, Project, ProjectContractor } from '../types';

const services = ['Moving company', 'TV mounting', 'Donation', 'Crating', 'Disposal', 'Private seller', 'Storage'];
const roles = ['Sales rep', 'Executive assistant', 'Dispatcher', 'Driver', 'Crew lead', 'Technician', 'Coordinator', 'Owner', 'Seller'];
const field = 'block w-full min-w-0 min-h-11 mt-1 px-2.5 py-2 rounded-lg border border-ios-gray-300 bg-white text-base font-normal text-teal-950 focus:border-teal-600 focus:ring-2 focus:ring-teal-100 focus:outline-none';
const button = 'min-h-11 px-3 py-2 rounded-lg font-semibold text-sm text-teal-800 bg-teal-50 hover:bg-teal-100';
const grid = 'grid gap-3 sm:grid-cols-2';
const trim = (value?: string) => value?.trim() || '';

interface Choice {
  crmId: string | null;
  details: ContactDetails;
  source: string;
}

/** Keep CRM links live. A local contact contributes only the public contact fields. */
function contactFields(d: ContactDetails) {
  return { ...emptyContactDetails(), name: trim(d.name), workPhone: trim(d.workPhone), cellPhone: trim(d.cellPhone), email: trim(d.email) };
}

function ContactPicker({ project, added, choose, close }: {
  project: Project; added: ContractorContact[]; choose: (choice: Choice) => void; close: () => void;
}) {
  const { state } = useApp();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(25);
  const admin = state.access.level === 'admin';
  const used = new Set(added.map(c => c.crmId).filter(Boolean));
  const choices: Choice[] = [];
  for (const row of project.inputs.contacts ?? []) {
    if (row.crmId && used.has(row.crmId)) continue;
    const { details, missing } = resolveContact(row, state.crmContacts);
    if (missing) continue;
    choices.push({ crmId: row.crmId, details, source: row.crmId ? 'Project · CRM link' : 'Project · copy' });
    if (row.crmId) used.add(row.crmId);
  }
  if (admin) {
    for (const entry of state.crmContacts) {
      if (!used.has(entry.id)) choices.push({ crmId: entry.id, details: entry, source: 'CRM link' });
    }
  }
  const q = query.trim().toLowerCase();
  const matches = choices.filter(({ details: c }) =>
    [c.company, c.name, c.contactType, c.email, c.cellPhone, c.workPhone].join(' ').toLowerCase().includes(q));
  return (
    <div className="rounded-xl bg-teal-50 p-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold">{admin ? 'Project contacts & CRM' : 'Project contacts'}</h4>
        <button type="button" onClick={close} className="min-h-11 px-2 text-teal-700">Close</button>
      </div>
      <input type="search" autoFocus aria-label="Search existing contacts" placeholder="Search name or company" value={query}
        className={field} onChange={e => { setQuery(e.target.value); setLimit(25); }}
        onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
      <div className="max-h-52 mt-2 overflow-y-auto overscroll-contain divide-y divide-teal-100">
        {matches.slice(0, limit).map(({ crmId, details, source }, i) => (
          <button type="button" key={crmId || 'project-' + i} onClick={() => choose({ crmId, details, source })}
            className="block text-left w-full py-2 px-1 hover:bg-teal-100 min-h-11 [overflow-wrap:anywhere]">
            <span className="block font-semibold">{contactSummary(details)}</span>
            <span className="text-xs text-teal-800">{[source, details.contactType, details.cellPhone || details.workPhone || details.email].filter(Boolean).join(' · ')}</span>
          </button>
        ))}
        {!matches.length && <p className="py-2 text-sm">No other contacts match. You can add a new contact below.</p>}
        {matches.length > limit && <button type="button" className={button} onClick={() => setLimit(limit + 25)}>Show more</button>}
      </div>
    </div>
  );
}

export function ContractorForm({ initial, project, onSave, onCancel }: {
  initial?: ProjectContractor;
  project: Project;
  onSave: (value: ProjectContractor) => void;
  onCancel: () => void;
}) {
  const { state } = useApp();
  const [original] = useState<ProjectContractor>(() => initial ?? {
    id: crypto.randomUUID(), company: '', service: services[0], contacts: [],
  });
  const [draft, setDraft] = useState(original);
  const [custom, setCustom] = useState(!services.includes(original.service));
  const [pick, setPick] = useState(false);
  const [primary, setPrimary] = useState(original.contacts.find(c => c.primary)?.id);
  const firstCall = primary ?? suggestedPrimary(draft.contacts);
  const roleList = useId();
  const dirty = draft !== original || primary !== original.contacts.find(c => c.primary)?.id;
  useBeforeUnload(dirty);

  function add(choice?: Choice) {
    const id = crypto.randomUUID();
    const item: ContractorContact = {
      id, role: choice?.details.contactType || '', crmId: choice?.crmId ?? null,
      ...(!choice?.crmId && { details: choice ? contactFields(choice.details) : emptyContactDetails() }),
    };
    setDraft({ ...draft, company: trim(draft.company) ? draft.company : choice?.details.company || choice?.details.name || '',
      contacts: [...draft.contacts, item] });
    setPick(false);
    requestAnimationFrame(() => document.getElementById('role-' + id)?.focus());
  }
  function change(row: ContractorContact, patch: Partial<ContractorContact>) {
    setDraft({ ...draft, contacts: draft.contacts.map(c => c.id === row.id ? { ...c, ...patch } : c) });
  }
  function remove(row: ContractorContact) {
    if (row.id === primary) setPrimary(undefined);
    setDraft({ ...draft, contacts: draft.contacts.filter(c => c.id !== row.id) });
  }

  function currentBooking() {
    const contacts = draft.contacts.map(row => {
      const contact: ContractorContact = { id: row.id, role: trim(row.role) || 'Contact', crmId: row.crmId, primary: firstCall === row.id };
      if (!row.crmId && row.details) contact.details = { ...row.details, ...contactFields(row.details), company: trim(draft.company) };
      return contact;
    });
    return contractorAfterEdit(initial, { ...draft, company: trim(draft.company), service: trim(draft.service), date: draft.date || undefined,
      time: trim(draft.time) || undefined, notes: trim(draft.notes) || undefined, contacts });
  }

  const next = currentBooking();
  const confirmed = initial && contractorConfirmed(initial, project, state.shiftTimes);
  const resetsConfirmation = confirmed && !next.confirmedAt;
  return (
    <form className="space-y-4 text-sm font-medium text-teal-900" onSubmit={e => { e.preventDefault(); onSave(next); }}
      onInvalidCapture={e => { const group = (e.target as HTMLElement).closest('details'); if (group) group.open = true; }}>
      <div className={grid}>
        <label className="min-w-0">Service
          <select className={field} value={custom ? '' : draft.service} onChange={e => {
            setCustom(!e.target.value);
            setDraft({ ...draft, service: e.target.value });
          }}>
            {services.map(s => <option key={s}>{s}</option>)}
            <option value="">Other</option>
          </select>
        </label>
        {custom && <label>Custom service<input className={field} required pattern=".*\S.*" value={draft.service}
          onChange={e => setDraft({ ...draft, service: e.target.value })} /></label>}
        <label className={custom ? 'sm:col-span-2' : ''}>Company or individual
          <input className={field} required pattern=".*\S.*" value={draft.company} autoComplete="off"
            onChange={e => setDraft({ ...draft, company: e.target.value })} />
        </label>
      </div>
      <div className={grid}>
        <div className="min-w-0">
          <label>Service date
            <input type="date" className={field} value={draft.date || ''} onChange={e => setDraft({ ...draft, date: e.target.value })} />
          </label>
          <p className="mt-1 text-xs font-normal text-ios-gray-600">Leave blank for all move days.</p>
        </div>
        <label>Time or window<input className={field} placeholder="9–11 am" value={draft.time || ''}
          onChange={e => setDraft({ ...draft, time: e.target.value })} /></label>
      </div>
      <section className="space-y-3 border-t border-ios-gray-200 pt-3">
        <h3 className="font-semibold text-base">Contractor contacts</h3>
        <p className="text-xs font-normal text-ios-gray-600">Add each person separately. The primary contact appears first on Move Day.</p>
        <datalist id={roleList}>{roles.map(role => <option key={role} value={role} />)}</datalist>
        {draft.contacts.map((row, index) => {
          const { details, missing, linked } = resolveContact(row, state.crmContacts);
          const blocked = !!row.crmId && state.crmRelationships.some(r => r.id === row.crmId && r.status === 'Do not contact');
          const label = missing ? 'Contact removed from CRM' : details.name || details.company || 'Contact ' + (index + 1);
          const set = (patch: Partial<ContactDetails>) => change(row, { details: { ...details, ...patch } });
          return (
            <details key={row.id} open={!initial?.contacts.some(c => c.id === row.id)}
              className="rounded-xl border border-ios-gray-200 bg-white min-w-0 [overflow-wrap:anywhere]">
              <summary className="cursor-pointer px-3 py-3 bg-ios-gray-100 rounded-xl text-sm">
                <span className="font-semibold">{label}</span>{row.role && ' · ' + row.role}
                {firstCall === row.id && <span className="inline-block ml-2 rounded-md bg-teal-100 text-teal-800 font-semibold text-xs px-2 py-0.5">Primary</span>}
              </summary>
              <div className="p-3 space-y-3">
                {linked && (missing ? <p className="text-amber-800">This CRM link is unavailable. Remove it and choose a different person.</p> :
                  <div className="text-xs space-y-1">
                    <p className="text-teal-700">Linked to CRM · {contactSummary(details)}</p>
                    <p>{blocked ? 'Do not contact' : [details.cellPhone, details.workPhone, details.email].filter(Boolean).join(' · ')}</p>
                  </div>)}
                <div className={grid}>
                  <label className={linked ? 'sm:col-span-2' : ''}>Role
                    <input className={field} id={'role-' + row.id} list={roleList} placeholder="Driver, sales rep…" value={row.role}
                      onChange={e => change(row, { role: e.target.value })} />
                  </label>
                  {!linked && <>
                    <label>Contact name<input className={field} value={details.name} autoComplete="off" onChange={e => set({ name: e.target.value })}
                      required={![details.cellPhone, details.workPhone, details.email].some(trim)} pattern=".*\S.*" /></label>
                    <label>Cell phone<input type="tel" className={field} value={details.cellPhone} autoComplete="off"
                      onChange={e => set({ cellPhone: e.target.value })} /></label>
                    <label>Work phone<input type="tel" className={field} value={details.workPhone} autoComplete="off"
                      onChange={e => set({ workPhone: e.target.value })} /></label>
                    <label className="sm:col-span-2">Email<input type="email" className={field} value={details.email} autoComplete="off"
                      onChange={e => set({ email: e.target.value })} /></label>
                  </>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2">
                  <label className="flex items-center min-h-11 gap-2 text-xs">
                    <input type="radio" name="primary" className="size-5 accent-teal-700" checked={firstCall === row.id}
                      onClick={() => setPrimary(row.id)} onChange={() => setPrimary(row.id)} />Primary on Move Day
                  </label>
                  <button type="button" className="text-red-700 min-h-11" onClick={() => remove(row)}>Remove</button>
                </div>
              </div>
            </details>
          );
        })}
        {pick && <ContactPicker project={project} added={draft.contacts} choose={add} close={() => setPick(false)} />}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button + ' flex-1'} onClick={() => add()}>+ Add contact</button>
          {(!!project.inputs.contacts?.length || (state.access.level === 'admin' && !!state.crmContacts.length)) &&
            <button type="button" className={button + ' flex-1'} aria-expanded={pick} onClick={() => setPick(!pick)}>Choose existing</button>}
        </div>
      </section>
      <label className="block">Notes
        <textarea className={field} rows={2} value={draft.notes || ''} placeholder="Parking, equipment or instructions"
          onChange={e => setDraft({ ...draft, notes: e.target.value })} />
      </label>
      {confirmed && <p role="status" className={'rounded-xl px-3 py-2 text-sm ' +
        (resetsConfirmation ? 'bg-amber-50 text-amber-900' : 'bg-teal-50 text-teal-900')}>
        {resetsConfirmation ? 'Saving these changes resets confirmation. Reconfirm the updated arrangements with the contractor.' :
          'Confirmation stays in place for notes-only edits.'}
      </p>}
      <footer className="flex flex-wrap gap-2 justify-end border-t border-ios-gray-200 pt-3">
        <button type="button" className={button} onClick={onCancel}>Cancel</button>
        <button type="submit" className="min-h-11 px-4 py-2 rounded-lg font-semibold text-white bg-teal-700 hover:bg-teal-800">Save contractor</button>
      </footer>
    </form>
  );
}
