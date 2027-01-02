import { useMemo, useState } from 'react';
import { useApp } from '../store/AppContext';
import { dayLabel } from '../lib/crmRelationships';
import { dashboardFilters, dashboardRows, filterDashboard, type DashboardFilter } from '../lib/projectDashboard';
import type { TaskWithStatus } from '../lib/automations';
import { ProjectHoursReport } from './ProjectHoursReport';

export function ProjectDashboard({ tasks, today }: { tasks: TaskWithStatus[]; today: string }) {
  const { state, dispatch } = useApp();
  const [filter, setFilter] = useState<DashboardFilter>('All active');
  const [all, setAll] = useState(false);
  const [recent, setRecent] = useState(false);
  const [report, setReport] = useState(false);
  const rows = useMemo(() => dashboardRows(state, tasks, today), [state, tasks, today]);
  if (state.access.level === 'team') return null;
  const filtered = filterDashboard(rows, filter);
  const sorted = recent ? [...filtered].sort((a,b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')) : filtered;
  const shown = all ? sorted : sorted.slice(0,5);

  return (
    <section aria-label="Project dashboard" className="text-teal-950">
      <div className="flex flex-wrap justify-between items-center gap-x-2 mb-2">
        <h2 className="text-lg font-semibold">Project dashboard</h2>
        <div className="flex gap-4 items-center">
        <button type="button" aria-pressed={recent} onClick={() => { setRecent(!recent); setAll(false); }}
          className="min-h-11 text-sm text-teal-700 aria-pressed:font-semibold aria-pressed:underline underline-offset-4">Recent first</button>
        <button type="button" onClick={() => setReport(true)} className="inline-flex items-center gap-1 min-h-11 text-sm font-semibold text-teal-700">
          <svg className="size-4" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true">
            <path d="M3 2v15h15M7 13V8m4 5V3m4 10V6" />
          </svg>
          Hours report
        </button>
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2 mb-3" role="group" aria-label="Filter active projects">
        {dashboardFilters.map(f =>
          <button type="button" key={f} onClick={() => { setFilter(f); setAll(false); }} aria-pressed={f === filter}
            className="min-h-11 rounded-xl px-2.5 sm:px-3 text-xs font-medium flex items-center justify-between gap-1 text-left bg-white text-teal-800 border border-ios-gray-200 hover:border-teal-600 aria-pressed:bg-teal-800 aria-pressed:border-teal-800 aria-pressed:text-white">
            {f} <span className="text-base font-semibold tabular-nums">{filterDashboard(rows,f).length}</span>
          </button>)}
      </div>
      <ul className="bg-white border border-ios-gray-200 rounded-2xl overflow-hidden divide-y divide-ios-gray-200">
        {shown.map(row => {
          const open = (tab: 'move-day' | 'plan' | 'schedule') => {
            dispatch({ type:'SET_ACTIVE_PROJECT', id:row.id });
            dispatch({ type:'SET_ACTIVE_TAB', tab, moveDayDate:tab === 'move-day' ? row.date : undefined });
          };
          const review = () => dispatch({ type:'SET_ACTIVE_TAB', tab:'automations',
            automationProjectId:row.id, automationWrapUp:filter === 'Wrap-up', automationView:row.due.length ? 'due' : 'upcoming' });
          const count = row.due.length || row.checks.length;
          const wrap = filter === 'Wrap-up' && row.wrap;
          const summary = wrap ? 'Wrap-up' : (row.urgent ? row.urgent + ' urgent · ' : '') +
            count + (row.due.length ? ' due' : ' upcoming');
          const priority = row.urgent ? 'text-rose-700' : row.due.length ? 'text-amber-800' : 'text-teal-700';
          const when = row.live ? 'Move' : row.target ? 'Target' : 'Last move';
          return (
            <li key={row.id} className="py-2 px-3 sm:px-4 md:flex md:gap-4 items-center [overflow-wrap:anywhere]">
              <div className="flex flex-1 min-w-0 gap-3 items-center">
                <button type="button" onClick={() => open('plan')} className="flex-1 min-w-0 min-h-11 text-left hover:text-teal-700"
                  aria-label={'View plan for ' + row.name}>
                  <span className="block text-[15px] font-semibold">{row.name}</span>
                  <span className="block text-xs text-ios-gray-600">{[row.community, row.manager && 'PM · ' + row.manager].filter(Boolean).join(' · ')}</span>
                </button>
                <button type="button" onClick={() => open(row.live ? 'move-day' : 'schedule')}
                  aria-label={(row.live ? 'Open Move Day' : 'Open schedule') + ' for ' + row.name + (row.date ? ' on ' + row.date : '')}
                  className="shrink-0 min-h-11 text-right text-xs font-medium text-teal-700">
                  {row.date ? <>{when}<span className="block font-semibold">{dayLabel(row.date)}</span></> : 'No move date'}
                </button>
              </div>
              <div className="flex items-center md:w-[43%] gap-3">
                {row.draft && <button type="button" className="min-h-11 text-xs font-medium text-amber-800 underline shrink-0"
                  onClick={() => open('schedule')}>Review draft</button>}
                {row.first ? <button type="button" onClick={review} aria-label={'Review reminders for ' + row.name}
                  className="flex-1 min-w-0 text-left min-h-11 flex gap-2 items-center justify-between">
                  <span className="min-w-0">
                    <span className={'text-xs font-semibold block ' + priority}>{summary}</span>
                    <span className="block text-[13px] text-ios-gray-700 truncate">{wrap ? wrap.title : row.first.title}</span>
                  </span>
                  <span className="text-lg text-teal-700" aria-hidden="true">›</span>
                </button> : <span className="text-xs text-ios-gray-600">No open reminders</span>}
              </div>
            </li>
          );
        })}
        {!shown.length && <li className="px-4 py-6 text-center text-sm text-ios-gray-600">
          {rows.length ? 'No projects match this view.' : 'No active projects yet.'}
        </li>}
      </ul>
      {filtered.length > 5 && <button onClick={() => setAll(!all)} type="button"
        className="min-h-11 w-full text-sm font-semibold text-teal-700">{all ? 'Show fewer' : 'Show all ' + filtered.length + ' projects'}</button>}
      {report && <ProjectHoursReport close={() => setReport(false)} />}
    </section>
  );
}
