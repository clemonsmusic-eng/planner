import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { MoveStop, Project, ProjectContractor } from '../types';
import { useApp } from '../store/AppContext';
import { dayLabel } from '../lib/crmRelationships';
import { projectLabel } from '../lib/moveDay';
import { changeRow, contractorConfirmed, contractorPeople, moveContractors, orderedStops, phoneHref, placements, reorderStop, setContractorConfirmation } from '../lib/projectLogistics';
import { ContractorForm } from './ContractorForm';
import { StopForm } from './MoveStops';

const panel = 'min-w-0 rounded-2xl border border-ios-gray-200 bg-white text-teal-950 [overflow-wrap:anywhere]';
const button = 'inline-flex items-center justify-center min-h-11 rounded-xl text-[13px] font-semibold px-3 text-teal-800 bg-teal-50 hover:bg-teal-100 disabled:text-ios-gray-400 disabled:bg-ios-gray-100';
const quiet = 'px-2 min-h-11 text-[13px] rounded-lg font-semibold hover:bg-ios-gray-100';
const small = 'text-xs text-ios-gray-600';
const when = (entry: {date?:string; time?:string}) => [entry.date ? dayLabel(entry.date) : 'All move days', entry.time].filter(Boolean).join(' · ');

type Edit = { type: 'contractor'; initial?: ProjectContractor } | { type: 'stop'; initial?: MoveStop };
type Props = { project: Project; date?: string };

function EntryDialog({ title, project, error, close, children }: {
  title: string; project: Project; error: string; close: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={dialog} onCancel={close} aria-labelledby={id}
      className="w-[min(95vw,680px)] max-w-none max-h-[92dvh] rounded-2xl p-0 text-teal-950 backdrop:bg-black/40">
      <div className="flex flex-col max-h-[92dvh]">
        <header className="flex gap-2 items-center justify-between px-4 sm:px-6 py-3 border-b border-ios-gray-200">
          <div className="min-w-0">
            <h2 id={id} className="font-display text-lg font-semibold">{title}</h2>
            <p className="text-xs truncate text-ios-gray-600">{projectLabel(project)}</p>
          </div>
          <button type="button" aria-label="Close editor" onClick={close}
            className="rounded-full size-11 text-xl bg-ios-gray-100 shrink-0">×</button>
        </header>
        {error && <p role="alert" className="m-3 p-3 bg-amber-50 text-amber-900 rounded-lg text-sm">{error}</p>}
        <div className="overflow-y-auto overscroll-contain p-4 sm:px-6">{children}</div>
      </div>
    </dialog>
  );
}

function Confirmation({ project, provider }: { project: Project; provider: ProjectContractor }) {
  const { state, canEditProject, saveLogistics } = useApp();
  const [error, setError] = useState('');
  const confirmed = contractorConfirmed(provider, project, state.shiftTimes);
  const label = confirmed ? 'Undo confirmation' : provider.date ? 'Mark confirmed' : 'Confirm all move days';
  const scope = provider.date ? dayLabel(provider.date) : 'All move days';
  function toggle() {
    setError('');
    try {
      const latest = state.projects.find(p => p.id === project.id);
      if (!latest || !canEditProject(latest)) throw new Error('This project is no longer editable.');
      const contractors = setContractorConfirmation(latest, provider, !confirmed, state.shiftTimes);
      if (!saveLogistics(latest.id, { contractors })) throw new Error('Could not update this contractor.');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not update this contractor.');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className={'font-semibold rounded-md px-2 py-1 ' +
          (confirmed ? 'bg-teal-100 text-teal-900' : 'bg-amber-50 text-amber-900')}>
          {confirmed ? 'Confirmed' : 'Pending'}
        </span>
        {confirmed ? <time className={small} dateTime={provider.confirmedAt}>
          {new Date(provider.confirmedAt!).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </time> : provider.confirmedAt && <span className="text-amber-900">Check the updated schedule</span>}
      </div>
      {canEditProject(project) && <button type="button" className={confirmed ? quiet + ' text-teal-700' : button}
        aria-label={label + ' for ' + provider.company + ' · ' + scope} onClick={toggle}>{label}</button>}
      {error && <p role="alert" className="w-full text-xs text-rose-700">{error}</p>}
    </div>
  );
}

function Provider({ project, provider, edit, remove }: { project: Project; provider: ProjectContractor; edit?: () => void; remove: () => void }) {
  const { state } = useApp();
  const people = contractorPeople(provider, state.crmContacts, state.crmRelationships);
  const title = provider.company || provider.service;
  return (
    <article className="p-3 sm:p-4 space-y-2">
      <div className="flex flex-wrap justify-between items-center gap-x-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-[15px]">{title}</h3>
          {provider.company && <p className="font-medium text-sm text-teal-700">{provider.service}</p>}
        </div>
        {edit && <div>
          <button type="button" className={quiet} aria-label={'Edit contractor ' + title} onClick={edit}>Edit</button>
          <button type="button" className={quiet + ' text-rose-700'} aria-label={'Remove contractor ' + title} onClick={remove}>Remove</button>
        </div>}
      </div>
      <p className={small}>{when(provider)}</p>
      <Confirmation project={project} provider={provider} />
      {provider.notes && <p className="text-sm whitespace-pre-wrap">{provider.notes}</p>}
      {!people.length && <p className={small}>No contacts added yet.</p>}
      {people.map(p => (
        <div key={p.id} className="border-t border-ios-gray-100 pt-2">
          <div className="flex items-center gap-2 flex-wrap">
            <p className={'text-sm font-semibold ' + (p.missing ? 'text-amber-800' : '')}>{p.name}</p>
            {p.primary && <span className="rounded bg-teal-100 px-1.5 py-1 text-[11px] text-teal-800 font-medium">Move Day contact</span>}
          </div>
          {p.role && p.name !== p.role && <p className="text-sm text-ios-gray-600">{p.role}</p>}
          {p.blocked && <p className="text-xs text-rose-700">Do not contact</p>}
          {p.missing && <p className={small}>Edit the contractor to reconnect this person.</p>}
          <div className="flex flex-wrap gap-1.5 mt-1">
            {p.phones.map(n => <a key={n.href} href={n.href} className={button + ' max-w-full'}
              aria-label={'Call ' + p.name + ' ' + n.label + ' ' + n.display}>{n.label} · {n.display}</a>)}
            {p.manual.map(number => <span key={number} className="text-sm">{number}</span>)}
            {p.email && (p.mailto ? <a className={button + ' max-w-full'} href={p.mailto}>{p.email}</a> : <span className="text-sm">{p.email}</span>)}
          </div>
        </div>
      ))}
    </article>
  );
}

/** Put the primary field number one tap away, even with multiple office contacts. */
export function ContractorShortcuts({ project, date, open }: Props & { open: () => void }) {
  const { state } = useApp();
  if (state.access.level === 'team') return null;
  const providers = moveContractors(project, date);
  if (!providers.length) return null;
  return (
    <section className={panel + ' divide-y divide-ios-gray-200'}>
      <button type="button" className="flex items-center gap-2 px-4 w-full min-h-11 text-left" onClick={open}>
        <span className="font-semibold flex-1">Contractors</span>
        <span className="text-sm text-teal-700 font-medium">All contacts ›</span>
      </button>
      {providers.map(c => {
        const people = contractorPeople(c, state.crmContacts, state.crmRelationships);
        const person = people.find(p => p.phones.length) ?? people.find(p => !p.blocked && !p.missing);
        const phone = person?.phones[0];
        return (
          <div key={c.id} className="px-4 py-2 space-y-1">
            <div className="flex items-center gap-2">
              <button type="button" className="text-left min-w-0 min-h-11 flex-1" onClick={open}>
                <span className="block font-semibold text-sm">{[c.company, c.service].filter(Boolean).join(' · ')}</span>
                <span className="block text-xs font-semibold text-teal-700">{when(c)}</span>
                {person && <span className="block text-[13px] text-ios-gray-600">{[person.name, person.name !== person.role && person.role].filter(Boolean).join(' · ')}</span>}
              </button>
              {phone && <a href={phone.href} aria-label={'Call ' + person.name + ' ' + phone.display}
                className={button + ' shrink-0'}>Call</a>}
            </div>
            <Confirmation project={project} provider={c} />
          </div>
        );
      })}
    </section>
  );
}

function StopList({ project, edit, remove, move }: {
  project: Project; edit?: (s: MoveStop) => void; remove: (s: MoveStop) => void;
  move: (s: MoveStop, step: -1 | 1) => void;
}) {
  const stops = orderedStops(project.inputs.extraStops ?? []);
  return (
    <ol className="divide-y divide-ios-gray-200">
      {stops.map((s, index) => {
        const phone = phoneHref(s.phone);
        return (
          <li key={s.id} className="px-3 sm:px-4 py-3 space-y-1">
            <p className="text-xs font-semibold text-teal-700">{s.position === 'before' && project.inputs.moveType === 'Inbound' ? 'First stop' : placements[s.position]} · {when(s)}</p>
            <h3 className="font-semibold text-sm">{index + 1}. {s.name} <span className="font-normal text-ios-gray-600">· {s.kind}</span></h3>
            <p className="text-sm">{[s.address || 'Address unavailable', s.unit && 'Unit ' + s.unit].filter(Boolean).join(' · ')}</p>
            {s.notes && <p className="whitespace-pre-wrap text-sm">{s.notes}</p>}
            {(s.contactName || s.phone) && <p className="text-sm">
              {s.contactName}{' '}{phone ? <a className="inline-flex min-h-11 items-center font-medium text-teal-700 underline" href={phone}>{s.phone}</a> : s.phone}
            </p>}
            {edit && <div className="flex items-center flex-wrap gap-1">
              {[-1, 1].map(d => {
                const direction = d < 0 ? 'earlier' : 'later';
                return <button type="button" className={button + ' w-11 text-lg'} key={d}
                  aria-label={'Move ' + s.name + ' ' + direction} disabled={stops[index + d]?.position !== s.position}
                  onClick={() => move(s, d < 0 ? -1 : 1)}>{d < 0 ? '↑' : '↓'}</button>;
              })}
              <button type="button" className={quiet + ' ml-auto'} aria-label={'Edit stop ' + s.name} onClick={() => edit(s)}>Edit</button>
              <button type="button" className={quiet + ' text-rose-700'} aria-label={'Remove stop ' + s.name} onClick={() => remove(s)}>Remove</button>
            </div>}
          </li>
        );
      })}
    </ol>
  );
}

export function ProjectLogistics({ project, date, mode = 'inputs' }: Props & { mode?: 'plan' | 'inputs' | 'contacts' | 'route' }) {
  const { state, canEditProject, saveLogistics } = useApp();
  const [editor, setEditor] = useState<Edit>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  if (state.access.level === 'team') return null;
  const editable = canEditProject(project);
  const all = project.inputs.contractors ?? [];
  const providers = moveContractors(project, date);
  const pending = all.filter(c => !contractorConfirmed(c, project, state.shiftTimes)).length;
  const others = all.filter(c => !providers.includes(c));
  const stops = project.inputs.extraStops ?? [];
  const showProviders = mode !== 'route';
  const showStops = mode !== 'contacts';
  const showBoth = showProviders && showStops;

  function open(edit: Edit) {
    setNotice('');
    setError('');
    setEditor(edit);
  }
  function close() { setEditor(undefined); setError(''); }
  function save(change: () => Parameters<typeof saveLogistics>[1], message: string) {
    setNotice('');
    try {
      if (!editable || !saveLogistics(project.id, change())) throw new Error('This project is no longer editable.');
      setNotice(message);
      close();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save your changes.');
    }
  }
  const addProvider = <button type="button" className={button} onClick={() => open({ type: 'contractor' })}>+ Contractor</button>;
  const addStop = <button type="button" className={button} onClick={() => open({ type: 'stop' })}>+ Stop</button>;
  const providerRow = (c: ProjectContractor) => (
    <Provider key={c.id} project={project} provider={c} edit={editable ? () => open({ type: 'contractor', initial: c }) : undefined} remove={() => {
      if (window.confirm('Remove ' + (c.company || c.service) + ' and its contacts from this project? CRM entries will be kept.')) {
        save(() => ({ contractors: changeRow(all, c) }), 'Contractor removed.');
      }
    }} />
  );

  const list = <StopList project={project} edit={editable ? s => open({ type:'stop', initial:s }) : undefined}
    remove={s => {
      if (window.confirm('Remove ' + s.name + ' from this project’s route?')) {
        save(() => ({ extraStops: changeRow(stops, s) }), 'Stop removed.');
      }
    }}
    move={(s, step) => save(() => ({ extraStops: reorderStop(stops, s.id, step) }), 'Route updated.')} />;

  return (
    <section className={mode === 'route' ? 'text-teal-950' : panel}>
      <div className="flex gap-2 flex-wrap items-center justify-between px-3 sm:px-4 py-2">
        <h2 className="font-semibold text-base">
          {showBoth ? 'Contractors & extra stops' : showProviders ? 'Contractors' : 'Extra stops'}
        </h2>
        {editable && <div className="flex gap-2">{showProviders && addProvider}{showStops && addStop}</div>}
      </div>
      {mode === 'inputs' && editable && <p className={small + ' px-4 pb-3'}>Save these details separately, even when the schedule is locked.</p>}
      {notice && <p role="status" className="text-sm text-teal-800 px-4 pb-2">{notice}</p>}
      {error && !editor && <p role="alert" className="text-sm text-rose-700 px-4 pb-2">{error}</p>}
      {showProviders && !showBoth && <div className="divide-y divide-ios-gray-100">
        {!providers.length && <p className={small + ' px-4 pb-3'}>No contractors scheduled for this date.</p>}
        {providers.map(providerRow)}
        {!!others.length && <details>
          <summary className="text-sm font-medium px-4 py-3 cursor-pointer">Other dates ({others.length})</summary>
          {others.map(providerRow)}
        </details>}
      </div>}
      {showBoth && !!all.length && <details className="border-t border-ios-gray-200" open={mode === 'inputs'}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Contractors ({all.length})
          <span className={pending ? 'text-amber-800' : 'text-teal-700'}> · {pending ? pending + ' pending' : 'All confirmed'}</span>
          {' · ' + all.map(c => c.company || c.service).join(', ')}
        </summary>
        <div className="divide-y divide-ios-gray-200">{all.map(providerRow)}</div>
      </details>}
      {showStops && !!stops.length && <details className="border-t border-ios-gray-200" open={mode === 'inputs'}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          {mode === 'route' ? 'Manage stops for all dates' : 'Extra stops'} ({stops.length})
          {showBoth && ' · ' + orderedStops(stops).map(s => s.name).join(' → ')}
        </summary>
        {list}
      </details>}
      {editable && editor && <EntryDialog
        title={(editor.initial ? 'Edit ' : 'Add ') + (editor.type === 'stop' ? 'stop' : 'contractor')}
        project={project} error={error} close={close}>
        {editor.type === 'contractor' ?
          <ContractorForm project={project} initial={editor.initial} onCancel={close} onSave={value =>
            save(() => ({ contractors: changeRow(all, editor.initial, value) }),
              editor.initial?.confirmedAt && !value.confirmedAt ? 'Contractor saved. Confirmation reset.' : 'Contractor saved.')} /> :
          <StopForm project={project} initial={editor.initial} onCancel={close} onSave={value =>
            save(() => ({ extraStops: changeRow(stops, editor.initial, value) }), 'Stop saved.')} />}
      </EntryDialog>}
    </section>
  );
}
