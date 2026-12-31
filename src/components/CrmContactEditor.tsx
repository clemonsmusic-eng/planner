import { useLayoutEffect, useRef, useState } from 'react';
import { useApp, useBeforeUnload } from '../store/AppContext';
import type { ContactDetails, CrmContact } from '../types';
import { contactSummary, emptyContactDetails, projectsUsingContact } from '../lib/contacts';
import { possibleMatches } from '../lib/crmRelationships';
import { prepareContactSave, sameContact } from '../lib/crmDirectory';

const fieldStyle = 'mt-1 w-full min-h-[44px] rounded-lg border border-ios-gray-300 bg-white px-3 py-2 text-base font-normal text-teal-950 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100';
const labelStyle = 'block text-sm font-medium text-teal-900';

export function CrmContactEditor({ original, types, initialType, company, onSaved, onDeleted, onClose }: {
  original: CrmContact | null;
  types: string[];
  initialType: string;
  company: string;
  onSaved: (id: string) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { state, dispatch } = useApp();
  const [initial] = useState(() => original || {
    ...emptyContactDetails(), id: crypto.randomUUID(), company, contactType: initialType,
    createdAt: new Date().toISOString(), updatedAt: '',
  });
  const [draft, setDraft] = useState(initial);
  const [confirmation, setConfirmation] = useState<'delete' | 'discard' | null>(null);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = !sameContact(draft, initial);
  useBeforeUnload(dirty);
  const matches = possibleMatches(draft, state.crmContacts);
  const relationship = state.crmRelationships.find(row => row.id === draft.id);
  const [historyAtOpen] = useState(relationship?.updatedAt);
  const coordinatorFor = state.communityGroups.filter(g => g.coordinatorId === draft.id)
    .map(g => state.crmContacts.find(c => c.id === g.id)).filter((c): c is CrmContact => !!c).map(c => c.company || c.name);
  const linked = original ? projectsUsingContact(state.projects, original.id) : [];
  const projectNames = linked.map((p) => p.inputs.clientName || p.inputs.projectName || 'Untitled').join(', ');
  const current = state.crmContacts.find((c) => c.id === draft.id);
  const changed = !!original && (!current || !sameContact(current, original) || historyAtOpen !== relationship?.updatedAt);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const trigger = document.activeElement;
    modal.showModal();
    modal.querySelector('input')?.focus({ preventScroll: true });
    return () => {
      modal.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (confirmation) dialog.current?.querySelector<HTMLButtonElement>('[data-keep]')?.focus();
  }, [confirmation]);

  function close() {
    if (confirmation) setConfirmation(null);
    else if (dirty) setConfirmation('discard');
    else onClose();
  }

  function save() {
    const result = prepareContactSave(draft, original, state.crmContacts);
    if (!result.contacts) {
      setError(result.error);
      dialog.current?.querySelector<HTMLElement>('[name="' + (result.field || 'company') + '"]')?.focus();
      return;
    }
    if (result.contacts !== state.crmContacts) {
      dispatch({ type: 'UPDATE_CRM_CONTACTS', contacts: result.contacts });
      onSaved(draft.id);
    }
    onClose();
  }

  function remove() {
    if (!original || changed) return;
    dispatch({ type: 'UPDATE_CRM_CONTACTS', contacts: state.crmContacts.filter((c) => c.id !== original.id) });
    onDeleted();
    onClose();
  }

  function input(key: keyof ContactDetails, label: string, type = 'text', rows = 0) {
    const props = {
      className: fieldStyle, name: key, value: draft[key] ?? '',
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setDraft({ ...draft, [key]: e.target.value });
        setError('');
      },
    };
    return (
      <label className={labelStyle}>{label}
        {rows ? <textarea {...props} rows={rows} /> : <input {...props} type={type} />}
      </label>
    );
  }

  return (
    <dialog ref={dialog} aria-labelledby="contact-editor-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === dialog.current) close(); }}
      className="fixed inset-0 ml-auto mr-0 my-0 h-[100dvh] max-h-none w-full max-w-lg overflow-hidden p-0 shadow-2xl backdrop:bg-teal-950/35 text-teal-900">
      <form className="flex h-full flex-col bg-white" noValidate onSubmit={(event) => { event.preventDefault(); if (!confirmation) save(); }}>
        <header className="flex items-center justify-between border-b border-ios-gray-200 px-5 pb-3 pt-[calc(env(safe-area-inset-top)+12px)]">
          <h2 id="contact-editor-title" className="text-2xl font-semibold">{original ? 'Edit contact' : 'Add contact'}</h2>
          <button type="button" aria-label="Close editor" onClick={close}
            className="w-10 h-10 rounded-full bg-ios-gray-100 text-xl">×</button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 p-5" hidden={!!confirmation}>
          <div className="space-y-3">
            {input('company', 'Company')}
            {input('name', 'Contact name')}
            <label className={labelStyle}>Contact type
              <select className={fieldStyle} value={draft.contactType || ''}
                onChange={(e) => setDraft({ ...draft, contactType: e.target.value })}>
                <option value="">No type</option>
                {Array.from(new Set([...types, initial.contactType])).filter(Boolean).map((type) => <option key={type}>{type}</option>)}
              </select>
            </label>
          </div>
          <div className="border-t border-ios-gray-200 pt-4 grid xs:grid-cols-2 gap-3">
            {input('workPhone', 'Work phone', 'tel')}
            {input('cellPhone', 'Cell phone', 'tel')}
          </div>
          {input('email', 'Email', 'email')}
          {input('address', 'Address', 'text', 2)}
          {input('serviceDescription', 'Service description')}
          {input('notes', 'Notes', 'text', 3)}
          {linked.length > 0 && <p className="text-sm break-words text-ios-gray-600">Linked to {projectNames}</p>}
        </div>

        {confirmation ? (
          <section className="p-5 flex-1 overflow-auto space-y-4 text-sm" role="alert">
            <h3 className="text-xl font-semibold break-words">
              {confirmation === 'delete' ? 'Delete ' + contactSummary(initial) + '?' : 'Discard unsaved changes?'}
            </h3>
            {confirmation === 'delete' && (
              <p>Deleting this contact also removes its activity history and any pending follow-up.</p>
            )}
            {confirmation === 'delete' && !!coordinatorFor.length &&
              <p className="p-3 bg-amber-50 rounded-lg break-words text-amber-900">
                This will remove the Move Day coordinator for {coordinatorFor.join(', ')}.
              </p>}
            {confirmation === 'delete' && linked.length > 0 &&
              <p className="p-3 bg-amber-50 rounded-lg break-words text-amber-900">
                Used by {linked.length} project{linked.length === 1 ? '' : 's'} ({projectNames}). Deleting this contact will break those links.
              </p>}
            {confirmation === 'delete' && changed && <p>This contact or its activity history changed elsewhere. Close the editor and review it before deleting.</p>}
            <div className="flex flex-wrap gap-2 font-semibold">
              <button data-keep type="button" className="px-4 py-3 bg-ios-gray-100 rounded-xl" onClick={() => setConfirmation(null)}>Keep editing</button>
              {confirmation === 'delete'
                ? <button type="button" disabled={changed} className="px-4 py-3 bg-red-700 text-white rounded-xl disabled:opacity-40" onClick={remove}>Delete contact</button>
                : <button type="button" className="px-4 py-3 bg-red-700 text-white rounded-xl" onClick={onClose}>Discard changes</button>}
            </div>
          </section>
        ) : (
          <footer className="px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] border-t border-ios-gray-200">
            {relationship?.status === 'Do not contact' && <p className="mb-2 text-xs font-semibold text-red-800">Do not contact</p>}
            {!!matches.length && <p className="mb-2 text-xs rounded-lg p-2 bg-amber-50 text-amber-900 break-words">
              <strong>Possible duplicate</strong> · {contactSummary(matches[0].contact)} matches by {matches[0].field}.
              {matches.length > 1 && ' ' + (matches.length - 1) + ' other possible matches.'} Saving keeps the records separate.
            </p>}
            {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
            <div className="flex flex-wrap items-center gap-2 font-semibold text-sm">
              {original && <button type="button" onClick={() => setConfirmation('delete')}
                className="min-h-[44px] text-red-700 hover:underline">Delete</button>}
              <button type="button" className="ml-auto px-3 min-h-[44px] rounded-lg bg-ios-gray-100" onClick={onClose}>Cancel</button>
              <button type="submit" className="px-3 min-h-[44px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white">Save contact</button>
            </div>
          </footer>
        )}
      </form>
    </dialog>
  );
}
