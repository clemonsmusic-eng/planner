import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import type { Project } from '../types';
import { dayLabel } from '../lib/crmRelationships';
import { projectLabel } from '../lib/moveDay';
import { closeoutDetails, finishReviewedProject } from '../lib/projectCloseout';
import { equal } from '../lib/sameStoredValue';
import { useSync } from '../lib/sync/useSync';

const secondary = 'min-h-11 text-teal-800 font-semibold text-sm px-2 underline underline-offset-2';
const figure = (value: number | null) => value === null ? '—' : value + 'h';

export function ProjectCloseout({ project, date, today, close, completed }: {
  project: Project; date: string; today: string; close: () => void; completed: () => void;
}) {
  const { state, dispatch } = useApp();
  const sync = useSync();
  const [original] = useState({ project, date, template:state.checklistTemplate, today });
  const [error, setError] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const { hours, open, issues, later } = closeoutDetails(state,project,today);
  const changed = error || original.date !== date || original.today !== today || !equal(original.project, project) ||
    !equal(original.template, state.checklistTemplate);
  const clash = sync.conflicts.some(c => c.entity === 'projects' && c.id === project.id);
  const blocked = changed || clash || !!state.scheduleDrafts[project.id];
  const admin = state.access.level === 'admin';
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function review(tab: 'plan' | 'checklist' | 'schedule') {
    close();
    dispatch({type:'SET_ACTIVE_PROJECT',id:project.id});
    dispatch({type:'SET_ACTIVE_TAB',tab});
  }
  function finish() {
    if (!admin || blocked) return;
    const accepted = finishReviewedProject(state, original.project, today, date);
    if (!accepted) { setError(true); return; }
    dispatch({ type:'REPLACE_PROJECT', project:accepted });
    completed();
  }
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby="closeout-title"
      className="w-[min(95vw,560px)] max-w-none max-h-[92dvh] rounded-2xl text-teal-950 p-0 backdrop:bg-black/40">
      <div className="flex flex-col max-h-[92dvh] [overflow-wrap:anywhere]">
        <header className="px-4 py-3 border-b border-ios-gray-200">
          <h2 id="closeout-title" className="font-semibold text-lg">Review completion</h2>
          <p className="text-sm">{projectLabel(project)} · {dayLabel(date)}</p>
        </header>
        <div className="overflow-y-auto p-4 space-y-4 text-sm">
          <section>
            <div className="grid grid-cols-3 text-center bg-teal-50 rounded-xl py-3 text-xs">
              {([['Budget',hours.budget],['Scheduled',hours.scheduled],['Logged',hours.logged]] as const).map(([label,value]) =>
                <div key={label}>{label}<strong className="block mt-1 text-lg font-semibold">{figure(value)}</strong></div>)}
            </div>
            {!!hours.missing && <p className="text-amber-900 mt-2">Missing time for {hours.missingNames.join(', ')}.</p>}
            <button className={secondary} onClick={() => review('plan')}>Review hours in Plan</button>
          </section>
          {!!later.length && <section className="rounded-xl bg-amber-50 p-3 text-amber-900">
            <h3 className="font-semibold">Contractors or stops still scheduled</h3>
            {later.map((v,i) => <p key={i}>{v.name} · {dayLabel(v.date)}</p>)}
            <p>Completing this project will stop its coordination reminders.</p>
          </section>}
          {!!issues.length && <section className="bg-rose-50 text-rose-900 p-3 rounded-xl">
            <h3 className="font-semibold">Unresolved Move Day issues</h3>
            <ul className="list-disc pl-4">{issues.map(i => <li key={i.id}>{i.text}</li>)}</ul>
          </section>}
          <section>
            <p className="font-semibold">{open.length} open checklist {open.length === 1 ? 'item' : 'items'}</p>
            {open.length > 0 && <details>
              <summary className="cursor-pointer py-3 text-teal-800">Show remaining items</summary>
              <ul className="space-y-2 max-h-48 overflow-y-auto">{open.map(item =>
                <li key={item.id}>{item.text}<span className="block text-xs text-ios-gray-600">{item.sectionName}</span></li>)}</ul>
            </details>}
            <button className={secondary} onClick={() => review('checklist')}>Open checklist</button>
          </section>
          {state.scheduleDrafts[project.id] && <button className={secondary} onClick={() => review('schedule')}>Review unpublished schedule first</button>}
          {admin && <p>Completing archives the project and lists it under Completed. The plan, files and open items are kept.</p>}
        </div>
        <footer className="border-t border-ios-gray-200 px-4 py-3">
          {(changed || clash) && <p role="alert" className="text-sm mb-2 text-amber-900">
            {clash ? 'Resolve the project sync conflict before completing.' : 'The project changed. Close and review it again.'}
          </p>}
          <div className="flex items-center justify-end gap-3">
            <button className={secondary} onClick={close}>Close</button>
            {admin && <button disabled={blocked} className="rounded-lg min-h-11 px-3 bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold"
              onClick={finish}>Complete project</button>}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
