import { useEffect, useRef, useState } from 'react';
import type { CrmContact, Project } from '../types';
import { contactSummary } from '../lib/contacts';
import {
  blockedDestination, composerLink, outreachDraft, outreachLabels, outreachRecipients,
  type OutreachChannel, type OutreachTemplate,
} from '../lib/outreach';
import { useApp } from '../store/AppContext';

const field = 'block mt-1 w-full min-w-0 min-h-[44px] rounded-lg border border-ios-gray-300 bg-white px-3 py-2 text-base font-normal text-teal-950 focus:outline-none focus:ring-2 focus:ring-teal-500';
const label = 'block text-sm font-medium text-teal-900';

interface Props {
  project?: Project;
  contact?: CrmContact;
  template: OutreachTemplate;
  date?: string;
  onClose: () => void;
}

/** Keep all edits in this dialog. Opening a native composer cannot tell us
 * whether the user eventually sent, saved, or discarded their message. */
export function OutreachDialog({ project, contact, template, date, onClose }: Props) {
  const { state } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const [recipientId, setRecipientId] = useState('');
  const [channel, setChannel] = useState<OutreachChannel>(() => contact?.cellPhone && !contact.email ? 'sms' : 'email');
  const [addresses, setAddresses] = useState<Partial<Record<OutreachChannel, string>>>({});
  const [edits, setEdits] = useState<{ subject?: string; body?: string; original?: string }>({});
  const [feedback, setFeedback] = useState('');
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // Always look up the published project and contact again. A sync can change
  // an address, opt-out or move date while the dialog is open.
  const published = state.projects.find(p => p.id === project?.id);
  const current = state.crmContacts.find(c => c.id === contact?.id);
  const blocked = new Set(state.crmRelationships.filter(r => r.status === 'Do not contact').map(r => r.id));
  const choices = published ? outreachRecipients(published, state.crmContacts, blocked) : [];
  const selected = choices.find(c => c.id === recipientId)?.details;
  const person = project ? selected : current;
  const address = addresses[channel] ?? (channel === 'email' ? person?.email : person?.cellPhone) ?? '';
  const draft = outreachDraft({ project: published, template, date, recipientName: person?.name, shiftTimes: state.shiftTimes });
  const subject = edits.subject ?? draft.subject;
  const body = edits.body ?? draft.body;
  const blockedPeople = state.crmContacts.filter(c => blocked.has(c.id));
  const unavailable = contact && blocked.has(contact.id) ? 'This contact is marked Do not contact.'
    : project && !published ? 'This project is no longer available.'
    : contact && !current ? 'This contact is no longer available.'
    : recipientId && !selected ? 'That contact is no longer available. Choose a different recipient.'
    : blockedDestination(channel, address, blockedPeople) ? 'This recipient matches a contact marked Do not contact.'
    : '';
  const ios = typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  const link = unavailable ? null : composerLink(channel, address, subject, body, ios);
  const email = channel === 'email';
  const warning = unavailable || (edits.original && edits.original !== draft.body
    ? 'The recipient or move details changed. Check your text or restore the template.'
    : draft.warning);
  const invalid = !link && !!address.trim() && !!body.trim() && !unavailable;

  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const anchor = document.activeElement;
    modal.showModal();
    return () => {
      modal.close();
      if (anchor instanceof HTMLElement && anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  }, [state.access.level]);

  async function copy() {
    if (unavailable || !body.trim()) return;
    try {
      await navigator.clipboard.writeText(body);
      setFeedback('Message copied.');
    } catch {
      text.current?.focus();
      text.current?.select();
      setFeedback('Use Copy on the selected text.');
    }
  }

  if (state.access.level !== 'admin') return null;

  return (
    <dialog ref={dialog} aria-labelledby="outreach-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 mx-auto mb-0 mt-auto w-full max-w-none max-h-[96dvh] sm:m-auto sm:max-w-xl overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white p-0 text-teal-900 shadow-xl backdrop:bg-teal-950/40">
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-ios-gray-200">
          <div className="min-w-0">
            <h2 id="outreach-title" className="font-semibold text-lg">{outreachLabels[template]}</h2>
            <p className="text-sm text-ios-gray-600 truncate">{project ? published?.inputs.clientName : current && contactSummary(current)}</p>
          </div>
          <button type="button" aria-label="Close draft" onClick={onClose}
            className="w-11 h-11 shrink-0 rounded-full text-2xl bg-ios-gray-100">×</button>
        </header>

        <div className="min-h-0 overflow-y-auto p-4 space-y-3">
          <div role="group" aria-label="Message type" className="rounded-xl flex gap-1 bg-ios-gray-100 p-1">
            {(['email', 'sms'] as const).map(mode => (
              <button type="button" key={mode} aria-pressed={mode === channel}
                onClick={() => { setChannel(mode); setFeedback(''); }}
                className="flex-1 rounded-lg min-h-[42px] text-sm font-semibold aria-pressed:bg-teal-700 aria-pressed:text-white">
                {mode === 'email' ? 'Email' : 'Text message'}
              </button>
            ))}
          </div>

          {project && (choices.length > 0 || recipientId) && (
            <label className={label}>Project contact
              <select value={recipientId} className={field} onChange={event => {
                setRecipientId(event.target.value);
                setAddresses({});
                setFeedback('');
              }}>
                <option value="">Enter a recipient manually</option>
                {choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          )}

          <label className={label}>{email ? 'Email address' : 'Mobile number'}
            <input className={field} type={email ? 'email' : 'tel'} autoComplete="off" value={address}
              aria-invalid={invalid} placeholder={email ? 'name@example.com' : 'Enter a mobile number'}
              onChange={e => { setAddresses({ ...addresses, [channel]: e.target.value }); setFeedback(''); }} />
          </label>
          {invalid && <p role="alert" className="text-sm text-red-700">
            {email ? 'Enter one valid email address.' : 'Enter one mobile number with the area code.'}
          </p>}
          {email && <label className={label}>Subject
            <input className={field} value={subject}
              onChange={e => { setEdits({ ...edits, subject: e.target.value }); setFeedback(''); }} />
          </label>}
          <label className={label}>Message
            <textarea ref={text} rows={9} className={field + ' leading-relaxed'} value={body}
              onChange={e => {
                setEdits({ ...edits, body: e.target.value, original: edits.original ?? draft.body });
                setFeedback('');
              }} />
          </label>
          {(body !== draft.body || subject !== draft.subject) && (
            <button type="button" className="text-sm text-teal-700 font-semibold underline min-h-[40px]"
              onClick={() => { setEdits({}); setFeedback(''); }}>Restore template</button>
          )}
        </div>

        <footer className="px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] border-t border-ios-gray-200 space-y-2">
          {warning && <p role="alert" className="text-sm text-amber-900 bg-amber-50 px-3 py-2 rounded-lg">{warning}</p>}
          <p className="text-xs text-ios-gray-600" role="status">
            {feedback || (online
              ? 'Review the recipient and message. Send from your own app. Copy the text if no app opens.'
              : 'Offline. Check the latest details before sending. Copy the draft to use it later.')}
          </p>
          <div className="flex gap-2 text-sm font-semibold">
            <button type="button" disabled={!!unavailable || !body.trim()} onClick={copy}
              className="flex-1 min-h-[46px] rounded-xl bg-teal-50 text-teal-800 disabled:opacity-50">Copy message</button>
            <a href={link ?? undefined} aria-disabled={!link}
              className="flex-1 min-h-[46px] flex items-center justify-center rounded-xl bg-teal-700 text-white aria-disabled:opacity-50">
              {email ? 'Open email' : 'Open Messages'}
            </a>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
