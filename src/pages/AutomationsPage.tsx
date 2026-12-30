import { useState } from 'react';
import { useApp } from '../store/AppContext';
import { AutomationRules } from '../components/AutomationRules';
import { OutreachDialog } from '../components/OutreachDialog';
import { shiftDate, type TaskWithStatus } from '../lib/automations';
import { useAutomations } from '../lib/useAutomations';
import { completeFollowUp, dayLabel, validDate } from '../lib/crmRelationships';
import { can } from '../lib/access';
import { sync } from '../lib/sync/engine';
import { syncSummary, useSync } from '../lib/sync/useSync';
import type { AutomationRecord, TabName } from '../types';

const action = 'px-3 min-h-11 text-[13px] font-semibold rounded-lg text-teal-800 bg-teal-50 hover:bg-teal-100';
const primary = 'px-3 min-h-11 text-[13px] font-semibold rounded-lg text-white bg-teal-800 hover:bg-teal-900 disabled:opacity-50';
const field = 'rounded-lg min-w-0 min-h-11 px-2 text-base sm:text-sm border border-ios-gray-300 bg-white text-teal-950';
const destinations: Partial<Record<TabName, string>> = {
  schedule: 'Schedule', inputs: 'Project details', staffing: 'Staffing', checklist: 'Checklist',
  furniture: 'Inventory', floorplans: 'Floor plans', crm: 'Contact', plan: 'Plan', supplies: 'Supplies', 'move-day': 'Move Day',
};
const views = { due: 'Due now', upcoming: 'Upcoming', snoozed: 'Snoozed', done: 'Done' };
type View = keyof typeof views;
function viewFor(task: TaskWithStatus, today: string): View {
  if (task.status !== 'open') return task.status;
  return task.critical || task.due <= today ? 'due' : 'upcoming';
}

function Snooze({ today, save, cancel }: { today: string; save: (date: string) => void; cancel: () => void }) {
  const tomorrow = shiftDate(today, 1);
  const [date, setDate] = useState(tomorrow);
  return (
    <form className="flex flex-wrap gap-2 items-center border-t border-ios-gray-200 mt-3 pt-3"
      onSubmit={e => { e.preventDefault(); if (validDate(date) && date > today) save(date); }}>
      <button type="button" className={action} onClick={() => save(tomorrow)}>Tomorrow</button>
      <button type="button" className={action} onClick={() => save(shiftDate(today, 7))}>In a week</button>
      <input type="date" className={field} aria-label="Snooze until" value={date} min={tomorrow} required onChange={e => setDate(e.target.value)} />
      <button className={primary}>Set date</button>
      <button type="button" className="text-sm px-2 min-h-11" onClick={cancel}>Cancel</button>
    </form>
  );
}

function TaskRow({ task, today, compose, notify }: {
  task: TaskWithStatus; today: string; compose: () => void; notify: (message: string) => void;
}) {
  const { state, dispatch, canEditProject, toggleChecklistItem, saveCrmRelationship, saveAutomationRecord } = useApp();
  const [snoozing, setSnoozing] = useState(false);
  const admin = state.access.level === 'admin';
  const project = state.projects.find(p => p.id === task.projectId);
  const editable = project ? canEditProject(project) : admin;
  const done = task.status === 'done';
  const active = task.status === 'open';
  const later = task.status === 'snoozed';
  const hasDraft = !!(project && state.scheduleDrafts[project.id]);
  const when = later ? 'Until ' + dayLabel(task.until!) : done ? 'Done' :
    task.due === today ? 'Today' : (task.due < today ? 'Overdue · ' : 'Due ') + dayLabel(task.due);

  function open() {
    if (task.projectId) dispatch({ type: 'SET_ACTIVE_PROJECT', id: task.projectId });
    dispatch({ type: 'SET_ACTIVE_TAB', tab: task.tab, crmContactId: task.contactId,
      staffingDate: task.tab === 'staffing' ? task.eventDate : undefined,
      moveDayDate: task.tab === 'move-day' ? task.eventDate : undefined });
  }
  function save(status: AutomationRecord['status'], until?: string) {
    if (!editable) return;
    if (status === 'done' && task.contactId) {
      const row = state.crmRelationships.find(r => r.id === task.contactId);
      if (row?.followUpDate && row.followUpDate === task.due) {
        if (saveCrmRelationship(completeFollowUp(row, today), row)) notify('Completed follow-up logged in CRM.');
        return;
      }
    }
    if (saveAutomationRecord({ id: task.id, projectId: task.projectId, status, until, due: task.due,
      label: task.subject + ' · ' + task.title, updatedAt: new Date().toISOString() })) {
      notify(status === 'done' ? 'Marked done.' : until ? 'Snoozed until ' + dayLabel(until) + '.' : 'Reminder reopened.');
    }
  }
  function complete() {
    if (!admin || !project || !task.closeout || !task.eventDate || hasDraft) return;
    if (!window.confirm('Complete ' + task.subject + ' with the date ' + dayLabel(task.eventDate) + '?\n\n' + task.detail +
      '\n\nThis archives the project and lists it under Completed. Your plan and files are retained.')) return;
    dispatch({ type: 'REPLACE_PROJECT', project: { ...project, updatedAt: new Date().toISOString(),
      inputs: { ...project.inputs, status: 'archived', completedMoveDate: task.eventDate } } });
    notify(task.subject + ' is now in Completed Projects.');
  }

  return (
    <li className={'bg-white px-3 sm:px-5 py-3 sm:py-4 [overflow-wrap:anywhere] ' + (task.critical ? 'border-l-4 border-rose-500' : '')}>
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold mb-1">
            <span className="text-teal-700">{task.category}</span>
            {task.critical && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">Urgent</span>}
            <span className={active && task.due < today ? 'text-amber-800' : 'text-ios-gray-600'}>{when}</span>
          </div>
          <h3 className="text-[15px] font-semibold">{task.title}</h3>
          <p className="text-sm font-medium">{task.subject}</p>
          <p className="mt-0.5 text-[13px] text-ios-gray-600">{task.detail}</p>
        </div>
        <div className="flex gap-1.5 items-center flex-wrap xl:justify-end xl:max-w-[52%] shrink-0">
          {task.message && admin && !done && <button className={primary} onClick={compose}>Review draft</button>}
          <button className={task.message || done ? action : primary} onClick={open}>{destinations[task.tab] ?? 'Open'}</button>
          {active && editable && task.actionable && <button className={action} onClick={() => save('done')}>Mark done</button>}
          {active && editable && !task.critical && <button className={action} aria-expanded={snoozing}
            onClick={() => setSnoozing(!snoozing)}>Snooze</button>}
          {!active && editable && <button className={action} onClick={() => save('open')}>{later ? 'Unsnooze' : 'Reopen'}</button>}
          {active && task.closeout && admin && !hasDraft && <button className={action} onClick={complete}>Complete project</button>}
          {active && task.closeout && admin && hasDraft && <span className="text-xs">Review the schedule draft first.</span>}
          {!editable && <span className="text-xs text-ios-gray-600">View only</span>}
        </div>
      </div>
      {active && task.checklist && project && <details className="mt-2 text-sm">
        <summary className="py-2 font-medium text-teal-800 cursor-pointer">Review checklist ({task.checklist.length})</summary>
        {task.checklist.map(item => (
          <label className="flex items-start gap-3 pt-2 pb-2 border-t border-ios-gray-100 min-h-11" key={item.id}>
            <input type="checkbox" className="mt-1 size-5 shrink-0 accent-teal-700" checked={false}
              disabled={!editable || !can(state.access.level, 'editDocuments')} onChange={() => toggleChecklistItem(project.id, item.id)} />
            <span>{item.text}<span className="block text-xs text-ios-gray-600">{dayLabel(item.dueDate!)} · {item.sectionName}</span></span>
          </label>
        ))}
      </details>}
      {active && snoozing && !task.critical && editable && <Snooze today={today} save={date => save('snoozed', date)} cancel={() => setSnoozing(false)} />}
    </li>
  );
}

export function AutomationsPage() {
  const { state } = useApp();
  const { tasks, today } = useAutomations();
  const admin = state.access.level === 'admin';
  const connection = useSync();
  const [view, setView] = useState<View>('due');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [projectId, setProjectId] = useState('');
  const [rules, setRules] = useState(false);
  const [outreachId, setOutreachId] = useState('');
  const [notice, setNotice] = useState('');
  const compose = tasks.find(t => t.id === outreachId);
  const categories = Array.from(new Set(tasks.map(t => t.category))).sort();
  const projects = Array.from(new Map(tasks.filter(t => t.projectId).map(t => [t.projectId!, t.subject])))
    .sort((a,b) => a[1].localeCompare(b[1]));
  const term = query.trim().toLowerCase();
  const filtered = tasks.filter(t => (!category || t.category === category) && (!projectId || t.projectId === projectId)
    && (!term || [t.subject,t.title,t.detail,t.category].join(' ').toLowerCase().includes(term)));
  const visible = filtered.filter(t => viewFor(t, today) === view);
  if (view === 'snoozed') visible.sort((a,b) => a.until!.localeCompare(b.until!));
  const urgent = filtered.filter(t => t.critical).length;
  const overdue = filtered.filter(t => t.status === 'open' && t.due < today).length;
  const reset = () => { setCategory(''); setQuery(''); setProjectId(''); };
  const filters = !!(query || category || projectId);

  return (
    <div className="h-full overflow-y-auto text-teal-950 pb-6">
      <header className="bg-white border-b border-ios-gray-200 px-4 sm:px-6 pt-[calc(env(safe-area-inset-top)+14px)] pb-4">
        <div className="flex gap-2 justify-between items-center flex-wrap">
          <div>
            <p className="text-xs font-medium text-teal-700">{dayLabel(today)}</p>
            <h1 className="font-display font-semibold text-xl sm:text-2xl">Automations</h1>
          </div>
          <div className="flex items-center gap-2">
            {connection.phase !== 'off' && <button disabled={connection.phase === 'syncing'} className={action}
              onClick={() => void sync()}>Sync now</button>}
            {admin && <button className={primary} onClick={() => setRules(true)}>Edit rules</button>}
          </div>
        </div>
        <p className="mt-2 text-[13px] text-ios-gray-600">
          Checks run when the planner opens, dates change or you edit a project. {admin && 'You review and send each message.'}
        </p>
        {connection.phase !== 'off' && <p className="text-xs mt-1 text-ios-gray-600">{syncSummary(connection)}</p>}
      </header>
      <div className="px-3 sm:px-6 pt-4 space-y-3">
        <div className="grid grid-cols-4 gap-1.5 sm:gap-3">
          {(Object.keys(views) as View[]).map(key => (
            <button key={key} aria-pressed={view === key} onClick={() => { setView(key); setNotice(''); }}
              className={'rounded-xl py-2 px-1 sm:p-3 sm:text-left border ' + (view === key ? 'bg-teal-800 border-teal-800 text-white' :
                'bg-white border-ios-gray-200 hover:border-teal-600')}>
              <span className="block text-[11px] sm:text-sm font-medium">{views[key]}</span>
              <span className="block text-xl sm:text-2xl font-semibold tabular-nums">{filtered.filter(t => viewFor(t,today) === key).length}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input type="search" placeholder="Search reminders" aria-label="Search reminders" className={field + ' flex-1'}
            value={query} onChange={e => setQuery(e.target.value)} />
          <div className="grid grid-cols-2 gap-2 sm:w-1/2">
            <select aria-label="Category" className={field} value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {Array.from(new Set([...categories,category])).filter(Boolean).map(c => <option key={c}>{c}</option>)}
            </select>
            <select aria-label="Project" className={field} value={projectId} onChange={e => setProjectId(e.target.value)}>
              <option value="">All projects</option>
              {projectId && !projects.some(([id]) => projectId === id) && <option value={projectId}>Selected project</option>}
              {projects.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          {filters && <button className="text-sm text-teal-800 min-h-10 font-semibold" onClick={reset}>Clear filters</button>}
        </div>
        <div className="flex flex-wrap gap-2 items-center justify-between text-xs text-ios-gray-600">
          <p>{view === 'due' ? urgent + ' urgent · ' + overdue + ' overdue' :
            view === 'upcoming' ? 'Due through ' + dayLabel(shiftDate(today, state.automationSettings.horizon)) :
            view === 'snoozed' ? 'Urgent issues return immediately.' : admin ? 'Completed reminders for current rules. Follow-ups are logged in CRM.' : 'Completed reminders for current rules.'}</p>
          {notice && <button aria-live="polite" className="text-teal-800 bg-teal-50 rounded px-2 py-1" onClick={() => setNotice('')}>{notice} ×</button>}
        </div>
        {visible.length ? (
          <ul className="rounded-xl divide-y divide-ios-gray-200 border border-ios-gray-200 overflow-hidden">
            {visible.map(t => <TaskRow key={t.id} task={t} today={today} compose={() => setOutreachId(t.id)} notify={setNotice} />)}
          </ul>
        ) : (
          <div className="text-center rounded-xl bg-white border border-ios-gray-200 px-4 py-8">
            <p className="font-semibold">{filters ? 'No matching items here' : view === 'due' ? 'Nothing needs attention right now' : 'No items here'}</p>
            <p className="text-sm text-ios-gray-600 mt-2">{filters ? 'Clear the filters or choose a different view.' :
              'Checks update automatically as work changes.'}</p>
          </div>
        )}
      </div>
      {admin && rules && <AutomationRules today={today} onClose={() => setRules(false)} />}
      {admin && compose?.message && <OutreachDialog template={compose.message} project={state.projects.find(p => p.id === compose.projectId)}
        contact={state.crmContacts.find(c => c.id === compose.contactId)} date={compose.eventDate} onClose={() => setOutreachId('')} />}
    </div>
  );
}
