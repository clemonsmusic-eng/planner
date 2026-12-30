import { useEffect, useMemo, useRef, useState } from 'react';
import { format, isValid } from 'date-fns';
import { can, canOpenTab } from '../lib/access';
import { parseDate, toISODate } from '../lib/dateUtils';
import { normalizeDocuments, totalPhotoCount } from '../lib/documents';
import { moveContacts, moveTasks, preferredVisit, projectLabel, publishedMoves, recordMoveIssue, type MoveVisit } from '../lib/moveDay';
import { buildExternalBookings, reviewedDays } from '../lib/staffing';
import { useApp } from '../store/AppContext';
import type { Project, TabName } from '../types';

const panel = 'min-w-0 rounded-2xl bg-white border border-ios-gray-200 overflow-hidden';
const action = 'flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 font-semibold text-sm text-teal-800 bg-teal-50 hover:bg-teal-100';
const heading = 'text-lg font-semibold leading-tight';
const icons = {
  map: 'M21 3 13 21l-2-8-8-2L21 3Z',
  call: 'M6 3h3l2 5-3 2a15 15 0 0 0 6 6l2-3 5 2v3a3 3 0 0 1-3 3A18 18 0 0 1 3 6a3 3 0 0 1 3-3Z',
  check: 'm3 6 2 2 4-5M12 6h9M3 16l2 2 4-5m3 3h9',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3V7Zm13 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  room: 'M3 3h18v18H3zM3 11h9V3m9 11h-6m-6 7v-5',
  box: 'm12 2 10 5v10l-10 5-10-5V7l10-5ZM2 7l10 5 10-5m-10 5v10M7 4.5l10 5V13',
  flag: 'M5 22V3c5-4 9 4 15 0v11c-6 4-10-4-15 0',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0"><path d={icons[name]} /></svg>;
}

const longDate = (date: string) => format(parseDate(date), 'EEE, MMM d, yyyy');
function dayNow() { return toISODate(new Date()); }

function Stop({ label, address, community, room }: { label: string; address?: string; community?: string; room?: string }) {
  const location = address?.trim();
  return (
    <div className="flex gap-3 items-center px-4 py-3">
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold text-xs text-teal-700">{label}</h3>
        {community?.trim() && <p className="font-semibold mt-0.5 break-words">{community}</p>}
        {room?.trim() && <p className="inline-block mt-1 rounded-md text-teal-900 bg-teal-50 px-2 py-1 font-semibold text-sm break-all">Room {room}</p>}
        <p className="text-sm text-ios-gray-600 mt-1 break-words">{location || 'Address unavailable'}</p>
      </div>
      {location && <a className={action} aria-label={'Directions to ' + label.toLowerCase()}
        href={'https://maps.apple.com/?dirflg=d&daddr=' + encodeURIComponent(location)} target="_blank" rel="noreferrer">
        <Icon name="map" />Maps
      </a>}
    </div>
  );
}

function Crew({ visit, manager }: { visit: MoveVisit; manager: boolean }) {
  const { state } = useApp();
  const { project, date, shifts } = visit;
  const lookup = useMemo(() => {
    const external = buildExternalBookings(state.projects, project.id, state.shiftTimes);
    const work = project.schedule!.days.filter(day => day.date === date);
    return new Map(reviewedDays(work, project.inputs, state.teamMembers, external)
      .flatMap(day => day.entries.map(e => [e.id, e] as const)));
  }, [state.projects, project, date, state.teamMembers, state.shiftTimes]);
  const owner = state.teamMembers.find(m => m.id === project.inputs.projectManagerId);
  return (
    <section className={panel}>
      <header className="flex items-center justify-between flex-wrap gap-1 px-4 py-3">
        <h2 className={heading}>Crew &amp; shifts</h2>
        {owner && <p className="text-xs text-ios-gray-600 break-words">PM · {owner.name}</p>}
      </header>
      {shifts.map(shift => (
        <div key={shift.key} className="border-t border-ios-gray-200">
          <h3 className="bg-teal-50 text-teal-900 font-semibold px-4 py-2 text-sm">{shift.range}</h3>
          <ul className="px-4 py-1">
            {shift.entries.map(row => {
              const e = lookup.get(row.id) ?? row;
              const label = e.assignedMember ? e.assignedMemberName || 'Unknown team member' : 'Open role';
              return (
                <li key={e.id} className="text-sm py-1.5">
                  <div className="flex gap-3 items-center justify-between">
                    <span className={'break-words min-w-0 font-medium ' + (!e.assignedMember ? 'text-amber-800' : '')}>{label}</span>
                    <span className="text-xs text-ios-gray-600">{e.role}</span>
                  </div>
                  {manager && e.status === 'conflict' && <p className="text-rose-700 text-xs mt-1">Assignment conflict · Check Schedule</p>}
                </li>
              );
            })}
          </ul>
          {shift.note && <p className="mx-4 mb-3 bg-amber-50 text-amber-900 p-3 rounded-lg whitespace-pre-wrap break-words text-sm">{shift.note}</p>}
        </div>
      ))}
    </section>
  );
}

function Contacts({ project }: { project: Project }) {
  const { state } = useApp();
  const contacts = moveContacts(project, state.crmContacts);
  return (
    <section className={panel}>
      <h2 className={heading + ' p-4'}>Project contacts</h2>
      {!contacts.length && <p className="text-sm text-ios-gray-600 px-4 pb-4">No contacts linked to this project.</p>}
      {contacts.map(c => (
        <div key={c.id} className="border-t border-ios-gray-200 px-4 py-3 break-words">
          <h3 className="font-semibold">{c.name || c.company || 'Contact'}</h3>
          <p className="text-sm text-ios-gray-600">{[c.type, c.name && c.company].filter(Boolean).join(' · ')}</p>
          {c.phones.length ? <div className="flex flex-wrap gap-2 mt-2">
            {c.phones.map(p => <a key={p.href} className={action + ' max-w-full'} href={p.href}
              aria-label={'Call ' + (c.name || c.company) + ' ' + p.label + ' ' + p.number}>
              <Icon name="call" /><span className="min-w-0 break-words">{p.label} · {p.number}</span>
            </a>)}
          </div> : <p className="text-xs mt-2 text-ios-gray-500">No phone number</p>}
        </div>
      ))}
    </section>
  );
}

function IssueDialog({ visit, save, close }: { visit: MoveVisit; save: (text: string) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="issue-title" onCancel={close}
      className="rounded-2xl max-h-[85dvh] w-[93vw] max-w-md text-teal-900 backdrop:bg-black/40">
      <form onSubmit={e => { e.preventDefault(); if (text.trim()) save(text); }}>
        <h2 id="issue-title" className={heading}>Log a move day issue</h2>
        <p className="text-sm mt-2 break-words">Add an open task to {projectLabel(visit.project)}’s checklist for {longDate(visit.date)}.</p>
        <textarea aria-label="Issue details" autoFocus required rows={4} maxLength={1000} placeholder="What needs attention?"
          className="text-base p-3 rounded-xl border border-ios-gray-300 my-4 w-full"
          value={text} onChange={e => setText(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={action} onClick={close}>Cancel</button>
          <button type="submit" disabled={!text.trim()} className="min-h-[44px] rounded-xl font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50">Save issue</button>
        </div>
      </form>
    </dialog>
  );
}

function MoveBrief({ visit, open }: { visit: MoveVisit; open: (tab: TabName) => void }) {
  const { state, dispatch, canEditProject, toggleChecklistItem } = useApp();
  const { project, date } = visit;
  const level = state.access.level;
  const manager = can(level, 'editDocuments');
  const editable = manager && canEditProject(project);
  const { inputs } = project;
  const docs = normalizeDocuments(project.documents);
  const tasks = useMemo(() => manager ? moveTasks(project, state.checklistTemplate, date) : null,
    [manager, project, date, state.checklistTemplate]);
  const [view, setView] = useState<'brief' | 'tasks' | 'contacts'>('brief');
  const [report, setReport] = useState(false);
  const [logged, setLogged] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  function show(next: typeof view) {
    setView(next);
    setLogged(false);
    body.current?.scrollTo(0, 0);
  }
  function saveIssue(text: string) {
    if (!editable || !tasks?.sectionId) return;
    dispatch({ type: 'UPDATE_CHECKLIST', id: project.id, checklist: recordMoveIssue(project, tasks.sectionId, date, text, crypto.randomUUID()) });
    setReport(false);
    show('tasks');
    setLogged(true);
  }
  const files = [
    { tab: 'floorplans', icon: 'room', label: 'Floor plans', count: docs.floorPlans.length },
    { tab: 'furniture', icon: 'box', label: docs.finalInventory ? 'Final inventory' : 'Inventory', count: (docs.finalInventory?.items ?? docs.furniture).length },
    { tab: 'photos', icon: 'camera', label: 'Photos', count: totalPhotoCount(docs) },
    { tab: 'project-supplies', icon: 'box', label: 'Supplies', count: docs.supplyUsage?.length ?? 0 },
  ] as const;
  return (
    <>
      {manager && (
        <div className="bg-white border-b border-ios-gray-200 px-3">
          <div className="grid grid-cols-3 gap-1 max-w-xl" role="group" aria-label="Move day views">
            {(['brief', 'tasks', 'contacts'] as const).map(tab => (
              <button key={tab} type="button" aria-pressed={tab === view} onClick={() => show(tab)}
                className="min-h-[46px] font-semibold text-sm border-b-[3px] border-transparent text-ios-gray-600 aria-pressed:border-teal-600 aria-pressed:text-teal-800">
                {tab === 'brief' ? 'Overview' : tab === 'contacts' ? 'Contacts' : 'Tasks ' + tasks?.done + '/' + tasks?.total}
              </button>
            ))}
          </div>
        </div>
      )}
      <div ref={body} className="flex-1 overflow-y-auto p-3 space-y-3 lg:p-5">
        {(!manager || view === 'brief') && (
          <>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs text-teal-700 font-medium">
                <span className="size-2 rounded-full bg-teal-600" />Published schedule
              </span>
              {editable && tasks?.sectionId && <button className={action + ' border border-teal-100'} onClick={() => setReport(true)}><Icon name="flag" />Log issue</button>}
            </div>
            <div className="grid gap-3 lg:grid-cols-2 items-start">
              <section aria-label="Move locations" className={panel + ' divide-y divide-ios-gray-200'}>
                {inputs.moveType !== 'Inbound' && <Stop label="Origin" address={inputs.originAddress} />}
                <Stop label="Destination" address={inputs.destinationAddress} community={inputs.community} room={inputs.roomNumber} />
              </section>
              <Crew visit={visit} manager={manager} />
            </div>
            {manager && inputs.specialNotes?.trim() && (
              <section className={panel + ' p-4'}>
                <h2 className={heading}>Project notes</h2>
                <p className="text-sm whitespace-pre-wrap break-words mt-2">{inputs.specialNotes}</p>
              </section>
            )}
            {manager && <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {files.filter(f => canOpenTab(level, f.tab)).map(f => (
                <button key={f.tab} className="rounded-xl border border-ios-gray-200 bg-white text-left flex gap-2 px-3 py-3 items-center text-teal-800 font-semibold text-sm hover:bg-teal-50" onClick={() => open(f.tab)}>
                  <Icon name={f.icon} /><span>{f.label} <span className="font-normal text-xs text-ios-gray-600">({f.count})</span></span>
                </button>
              ))}
            </div>}
            <button className={action + ' w-full'} onClick={() => open('schedule')}>Open schedule<Icon name="next" /></button>
          </>
        )}
        {manager && view === 'contacts' && <Contacts project={project} />}
        {tasks && view === 'tasks' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <h2 className={heading}>Due on move day</h2>
              {editable && tasks.sectionId && <button className={action} onClick={() => setReport(true)}><Icon name="flag" />Log issue</button>}
            </div>
            {logged && <p role="status" className="text-sm text-teal-800">Issue added to the project checklist.</p>}
            {!editable && <p className="text-xs text-ios-gray-600">Read only. The assigned PM or an admin can check off tasks.</p>}
            {!tasks.total && <div className={panel + ' p-4 text-sm'}>No tasks due on this date.</div>}
            {tasks.groups.map((group, i) => (
              <details className={panel} key={group.items[0].id} open={i === 0}>
                <summary className="cursor-pointer py-3 px-4 font-semibold text-sm">
                  {group.name} <span className="text-ios-gray-500 font-medium ml-1">{group.items.filter(t => t.done).length}/{group.items.length}</span>
                </summary>
                {group.items.map(task => (
                  <label key={task.id} className="cursor-pointer border-t border-ios-gray-200 px-4 py-3 flex items-start gap-3">
                    <input className="mt-0.5 size-5 shrink-0 accent-teal-700" type="checkbox" disabled={!editable} checked={task.done}
                      onChange={() => editable && toggleChecklistItem(project.id, task.id)} />
                    <span className="min-w-0 text-sm break-words">
                      <span className={task.done ? 'line-through text-ios-gray-500' : ''}>{task.text}</span>
                      {task.note && <span className="block text-xs text-ios-gray-600 mt-1">{task.note}</span>}
                    </span>
                  </label>
                ))}
              </details>
            ))}
            <button className={action + ' w-full'} onClick={() => open('checklist')}><Icon name="check" />Full checklist</button>
          </>
        )}
      </div>
      {editable && report && <IssueDialog visit={visit} save={saveIssue} close={() => setReport(false)} />}
    </>
  );
}

export function MoveDayPage() {
  const { state, dispatch } = useApp();
  const [today, setToday] = useState(dayNow);
  useEffect(() => {
    const tick = () => setToday(dayNow());
    const timer = window.setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, []);
  const moves = useMemo(() => publishedMoves(state.projects, state.shiftTimes), [state.projects, state.shiftTimes]);
  const active = useMemo(() => state.projects.filter(p => (p.inputs.status ?? 'active') === 'active')
    .sort((a, b) => projectLabel(a).localeCompare(projectLabel(b))), [state.projects]);
  const requested = active.find(p => p.id === state.activeProjectId);
  const [selectedDate, setSelectedDate] = useState(() => {
    const date = state.moveDayDate;
    return date && isValid(parseDate(date)) ? date : undefined;
  });
  const visit = preferredVisit(moves, requested?.id ?? null, today, selectedDate);
  const date = visit?.date ?? selectedDate;
  const project = visit?.project ?? requested;
  const dates = [...new Set(moves.map(m => m.date))].sort();
  const onDate = moves.filter(m => m.date === date);
  const todayCount = moves.filter(m => m.date === today).length;
  const other = active.filter(p => !onDate.some(m => m.project.id === p.id));
  function select(p: Project | undefined, next?: string) {
    setSelectedDate(next);
    dispatch({ type: 'SET_ACTIVE_PROJECT', id: p?.id ?? null });
  }
  function goDay(next: string) {
    const choices = moves.filter(m => m.date === next);
    const stay = choices.find(m => m.project.id === project?.id);
    select((stay ?? choices[0])?.project, next);
  }
  function open(tab: TabName) {
    if (!canOpenTab(state.access.level, tab)) return;
    if (project) dispatch({ type: 'SET_ACTIVE_PROJECT', id: project.id });
    dispatch({ type: 'SET_ACTIVE_TAB', tab });
  }
  const next = moves.find(m => m.date >= today && m.date !== date);
  return (
    <div className="h-full flex flex-col text-teal-900">
      <header className="bg-teal-800 text-white px-4 pb-3 space-y-2 pt-[calc(env(safe-area-inset-top)+10px)]">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display font-semibold text-2xl">Move Day</h1>
          <button className="rounded-xl font-semibold bg-white/10 min-h-[44px] text-sm px-3 hover:bg-white/20" onClick={() => goDay(today)}>Today ({todayCount})</button>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <label className="flex relative items-center justify-between min-h-[44px] gap-2 text-sm font-semibold rounded-xl bg-white/10 px-3 flex-1 md:flex-none">
            {date ? longDate(date) : 'Select date'} <Icon name="down" />
            <select aria-label="Move date" className="absolute inset-0 size-full opacity-0 text-base" value={date ?? ''} onChange={e => goDay(e.target.value)}>
              {!date && <option disabled value="">Select move date</option>}
              {date && !dates.includes(date) && <option disabled value={date}>{longDate(date)}</option>}
              {dates.map(d => <option key={d} value={d}>{longDate(d)}</option>)}
            </select>
          </label>
          <label className="relative flex items-center justify-between gap-3 min-h-[44px] min-w-0 w-full md:w-auto md:flex-1 rounded-xl bg-white/10 px-3">
            <span className="truncate font-semibold text-base">{project ? projectLabel(project) : 'Select active project'}</span><Icon name="down" />
            <select aria-label="Move project" className="absolute inset-0 size-full opacity-0 text-base" value={project?.id ?? ''}
              onChange={e => {
                const p = active.find(item => item.id === e.target.value);
                select(p, onDate.some(m => m.project.id === p?.id) ? date : undefined);
              }}>
              {!project && <option disabled value="">Select active project</option>}
              {!!onDate.length && <optgroup label="Moving this day">
                {onDate.map(({ project: p }) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
              </optgroup>}
              {!!other.length && <optgroup label="Other active projects">
                {other.map(p => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
              </optgroup>}
            </select>
          </label>
        </div>
        {onDate.length > 1 && <div className="flex gap-2 overflow-x-auto">
          {onDate.map(m => <button key={m.project.id} aria-pressed={project?.id === m.project.id} onClick={() => select(m.project, m.date)}
            className="px-3 py-2 rounded-lg text-sm shrink-0 max-w-[75%] truncate min-h-[44px] aria-pressed:bg-white aria-pressed:text-teal-900 bg-white/10">{projectLabel(m.project)}</button>)}
        </div>}
      </header>
      {visit ? <MoveBrief key={JSON.stringify([visit.project.id, visit.date, state.access.level])} visit={visit} open={open} /> : (
        <section className="overflow-y-auto p-4 m-3 rounded-2xl border border-ios-gray-200 bg-white text-center space-y-3">
          <h2 className={heading}>No published move shifts</h2>
          <p className="text-sm text-ios-gray-600">
            {project ? 'Open the project schedule to check its published dates.' : date === today ? 'No moves are scheduled today.' : 'Choose an active project or check the calendar.'}
          </p>
          {next && <button className={action + ' w-full'} onClick={() => select(next.project, next.date)}>
            {projectLabel(next.project)} · {longDate(next.date)} <Icon name="next" />
          </button>}
          <button className={action + ' w-full'} onClick={() => open(project ? 'schedule' : 'calendar')}>Open {project ? 'schedule' : 'calendar'}</button>
        </section>
      )}
    </div>
  );
}
