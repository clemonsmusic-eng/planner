import { useEffect, useState } from 'react';
import { useApp } from '../store/AppContext';
import type { CrmContact } from '../types';
import { supabase } from '../lib/supabase';
import { type CompletedClient, moveDateLabel } from '../lib/completedProjects';
import { toISODate } from '../lib/dateUtils';
import { contactHistory, dayLabel, moveTimeline } from '../lib/crmRelationships';

export function ProjectHistory({ contact, beforeOpen }: { contact: CrmContact; beforeOpen?: () => boolean }) {
  const { state, dispatch } = useApp();
  const [history, setHistory] = useState<CompletedClient[]>([]);
  const [status, setStatus] = useState(supabase ? 'loading' : 'ready');
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    const client = supabase;
    async function load() {
      const rows: CompletedClient[] = [];
      const size = 500;
      while (!controller.signal.aborted) {
        let page = client.from('completed_clients')
          .select('id, project_id, crm_id, first_name, last_name, nickname, community, room, move_date, month_day, move_type')
          .order('id').limit(size);
        if (rows.length) page = page.gt('id', rows[rows.length - 1].id);
        const { data, error } = await page.abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        rows.push(...data.map(h => ({ ...h, contacts: [], notes: '', pets: '' })));
        if (data.length < size) break;
      }
      setHistory(rows);
      setStatus('ready');
    }
    void load().catch(() => { if (!controller.signal.aborted) setStatus('unavailable'); });
    return () => controller.abort();
  }, []);
  const { active, archived, roles } = contactHistory(contact, state.projects, state.crmContacts, history);
  const timeline = moveTimeline(active, toISODate(new Date()));
  function section(title: string, rows: typeof timeline.upcoming, planning = false) {
    if (!rows.length && rows !== timeline.upcoming) return null;
    return <section className="mb-4">
      <h3 className="text-base font-semibold">{title} ({rows.length})</h3>
      {rows.map(({project:p, date}) => <button key={p.id + '/' + date} className="w-full text-left py-3 border-b border-ios-gray-200 hover:bg-teal-50" onClick={() => open(p.id)}>
        <span className="font-semibold break-words">{p.inputs.clientName || p.inputs.projectName} →</span>
        {assignments(p.id)}
        <span className="block text-ios-gray-600 mt-1 text-xs">{[planning && (p.inputs.status === 'draft' ? 'Draft' : 'Target'),
          date ? dayLabel(date) : 'No date yet', p.inputs.roomNumber && 'Room ' + p.inputs.roomNumber].filter(Boolean).join(' · ')}</span>
      </button>)}
    </section>;
  }
  function assignments(projectId: string) {
    return roles.get(projectId)?.map(role => (
      <span key={role} className="block mt-1 text-xs text-teal-800 font-medium break-words">{role}</span>
    ));
  }
  function open(id: string) {
    const project = state.projects.find(p => p.id === id);
    if (!project || (beforeOpen && !beforeOpen())) return;
    dispatch({ type: 'SET_ACTIVE_PROJECT', id });
    dispatch({ type: 'SET_ACTIVE_TAB', tab: project.schedule ? 'plan' : 'inputs' });
  }
  return (
    <div className="text-sm">
      {status === 'loading' && <p role="status">Checking Completed Projects…</p>}
      {status === 'unavailable' && <p className="text-amber-900 mb-2">Completed Projects is unavailable. Showing the projects on this device.</p>}
      {section('Upcoming moves', timeline.upcoming)}
      {section('Drafts & planning targets', timeline.planned, true)}
      {section('Past move days on open projects', timeline.previous)}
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
