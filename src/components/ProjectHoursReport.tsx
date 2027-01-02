import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import { can } from '../lib/access';
import { downloadBlob } from '../lib/inventoryExport';
import { projectHoursCsv, projectHoursReport, type HoursScope, type HoursSort } from '../lib/projectHoursReport';

const layout = 'grid gap-2 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,2fr)] sm:items-center';
const control = 'min-w-0 w-full min-h-[44px] rounded-xl border border-ios-gray-300 bg-white px-2 text-base sm:text-sm';

function Figures({ values }: { values: {
  budget: number | null; scheduled: number | null; logged: number | null;
  scheduledOver: number | null; loggedOver: number | null;
} }) {
  return (
    <span className="grid grid-cols-3 gap-1 text-center tabular-nums">
      {([
        ['Budget', values.budget, null],
        ['Scheduled', values.scheduled, values.scheduledOver],
        ['Logged', values.logged, values.loggedOver],
      ] as const).map(([label, hours, excess]) => (
        <span key={label}>
          <span className="block text-xs text-teal-800">{label}</span>
          <span className="block font-semibold">{hours === null ? '—' : hours + 'h'}</span>
          {!!excess && <span className="block text-xs font-semibold text-rose-700">{excess}h over</span>}
        </span>
      ))}
    </span>
  );
}

export function ProjectHoursReport({ close }: { close: () => void }) {
  const { state, dispatch } = useApp();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<HoursScope>('active');
  const [sort, setSort] = useState<HoursSort>('name');
  const report = projectHoursReport(state, { scope, query, sort });
  const dialog = useRef<HTMLDialogElement>(null);
  const allowed = !!report;
  useLayoutEffect(() => {
    if (!allowed) return;
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, [allowed]);
  if (!report) return null;
  const { rows, totals, historyOnly } = report;
  const gaps = [
    totals.noBudget && totals.noBudget + ' without a budget',
    totals.noSchedule && totals.noSchedule + ' without shifts',
    totals.noLogs && totals.noLogs + ' without logs',
    totals.partial && totals.partial + ' with partial logs',
  ].filter(Boolean);

  function openPlan(id: string) {
    close();
    dispatch({ type: 'SET_ACTIVE_PROJECT', id });
    dispatch({ type: 'SET_ACTIVE_TAB', tab: 'plan' });
  }

  return (
    <dialog ref={dialog} aria-labelledby="project-hours-title"
      onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      className="mx-auto mb-0 mt-auto w-full max-w-none sm:m-auto sm:w-[94vw] sm:max-w-4xl max-h-[94dvh] rounded-t-2xl sm:rounded-2xl bg-white p-0 shadow-xl text-teal-900 backdrop:bg-black/40">
      <div className="flex flex-col max-h-[94dvh]">
        <header className="flex items-center gap-2 border-b border-ios-gray-200 px-3 py-2 sm:px-5">
          <h2 id="project-hours-title" className="flex-1 text-xl font-bold">Project hours</h2>
          {can(state.access.level, 'exportFiles') && (
            <button type="button" disabled={!rows.length}
              className="min-h-[44px] rounded-xl px-3 font-semibold text-sm text-teal-800 bg-teal-50 hover:bg-teal-100 disabled:opacity-50"
              onClick={() => downloadBlob(new Blob([projectHoursCsv(report)], { type: 'text/csv;charset=utf-8' }), 'Project-hours-' + scope + '.csv')}>
              Export CSV
            </button>
          )}
          <button type="button" aria-label="Close hours report" className="size-11 rounded-full bg-ios-gray-100 text-2xl" onClick={close}>×</button>
        </header>
        <div className="overflow-y-auto overscroll-contain pb-[calc(env(safe-area-inset-bottom)+12px)]">
          <div className="grid grid-cols-2 sm:grid-cols-[1fr_9rem_11rem] gap-2 p-3 sm:px-5">
            <input type="search" aria-label="Search by client, project, community or manager" placeholder="Client, project, community or PM"
              className={control + ' col-span-2 sm:col-span-1'} value={query} onChange={e => setQuery(e.target.value)} />
            <select aria-label="Project status" className={control} value={scope} onChange={e => setScope(e.target.value as HoursScope)}>
              <option value="active">Active</option>
              <option value="archived">Completed</option>
              <option value="all">Both</option>
            </select>
            <select aria-label="Sort projects by" className={control} value={sort} onChange={e => setSort(e.target.value as HoursSort)}>
              <option value="name">Name A–Z</option>
              <option value="scheduledOver">Scheduled over</option>
              <option value="loggedOver">Logged over</option>
              <option value="missing">Missing time</option>
            </select>
          </div>
          {rows.length > 0 && (
            <div className="bg-teal-50 px-3 py-3 sm:px-5 border-y border-teal-100" aria-live="polite">
              <div className={layout + ' text-lg'}>
                <span className="font-semibold text-sm">{rows.length} project{rows.length !== 1 && 's'} · Totals</span>
                <Figures values={totals} />
              </div>
              {gaps.length > 0 && <p className="mt-2 text-xs text-teal-800">{gaps.join(' · ')}</p>}
              <p className="mt-2 text-xs text-teal-800">
                Scheduled hours include all published roles. Overages use each project’s budget. A dash means no hours recorded.
              </p>
              {totals.missing > 0 && (
                <p className="mt-1 text-xs font-medium text-amber-900">
                  {totals.missing} missing time {totals.missing === 1 ? 'entry' : 'entries'} · One per assigned person per project
                </p>
              )}
            </div>
          )}
          {historyOnly > 0 && (
            <p className="px-3 sm:px-5 py-2 text-xs text-ios-gray-600 border-b border-ios-gray-200">
              Excluded {historyOnly} imported {historyOnly === 1 ? 'record' : 'records'} without hour data.
            </p>
          )}
          {rows.length === 0 && <p role="status" className="p-8 text-center text-sm text-ios-gray-600">No projects match these filters.</p>}
          <ul className="divide-y divide-ios-gray-200">
            {rows.map(row => (
              <li key={row.id}>
                <button type="button" onClick={() => openPlan(row.id)}
                  className="block w-full px-3 sm:px-5 py-3 text-left hover:bg-ios-gray-100 break-words">
                  <span className={layout}>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-teal-700 underline underline-offset-2">
                        <span className="sr-only">Open plan for </span>{row.name}
                      </span>
                      {row.projectName && row.projectName !== row.name && <span className="block text-xs">{row.projectName}</span>}
                      <span className="block text-xs text-ios-gray-600 mt-0.5">
                        {[scope === 'all' && (row.status === 'active' ? 'Active' : 'Completed'), row.community, row.manager ? 'PM ' + row.manager : 'No PM'].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <Figures values={row} />
                  </span>
                  {row.missing > 0 && (
                    <span className="block mt-1.5 text-xs text-amber-900">
                      {row.partial ? 'Partial logs' : 'No logs yet'} · Missing time for {row.missingNames.join(', ')}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </dialog>
  );
}
