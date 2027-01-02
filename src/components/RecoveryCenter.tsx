import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { openTeamDraft } from '../lib/teamDraft';
import { getSyncState, sync } from '../lib/sync/engine';
import { readOutbox } from '../lib/sync/outbox';
import { useSync } from '../lib/sync/useSync';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { changedFields, fieldLabel, parts, previewLines, restoreBlock, scope, type Part, type Snapshot, type Version } from '../lib/recovery';
import { deviceId } from './DeviceSyncStatus';
import { ConfirmSheet } from './ConfirmSheet';

const tabs = ['Devices', 'History', 'Backups'] as const;
const input = 'min-w-0 min-h-11 bg-white rounded-lg border border-ios-gray-300 px-2.5 text-sm text-teal-950';
const button = 'min-h-11 text-sm font-semibold text-teal-700 disabled:opacity-50 underline underline-offset-2';
const date = (v: string | null) => v ? new Date(v).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No successful sync';
const types: Record<string, string> = { projects: 'Project', team_members: 'Team', crm_contacts: 'CRM contact',
  crm_relationships: 'Contact history', completed_clients: 'Completed client', app_settings: 'Settings', automation_actions: 'Automation' };
const action = { insert: 'Created', update: 'Edited', delete: 'Deleted', restore: 'Restored', daily: 'Saved' };
const pageSize = 15;

type Report = {
  user_id: string;
  device_id: string;
  label: string;
  last_success: string | null;
  reported_at: string;
  phase: string;
  pending: number;
  files: number;
  last_error: string | null;
  error_at: string | null;
  profiles: { full_name: string; email: string } | null;
};

function Devices({ refresh }: { refresh: number }) {
  const { session } = useAuth();
  const [reports, setReports] = useState<Report[]>();
  const [error, setError] = useState(false);
  const local = useSync();
  useEffect(() => {
    let request = 0;
    async function load() {
      if (!supabase) return;
      const number = ++request;
      try {
        const { data, error } = await supabase.from('planner_devices')
          .select('*,profiles(full_name,email)').order('reported_at', { ascending: false });
        if (number !== request) return;
        if (error) throw error;
        setReports(data as unknown as Report[]);
        setError(false);
      } catch { if (number === request) setError(true); }
    }
    void load();
    window.addEventListener('planner-device-reported', load);
    const timer = window.setInterval(load, 60000);
    return () => { ++request; clearInterval(timer); window.removeEventListener('planner-device-reported', load); };
  }, [refresh]);
  const here = (r: Report) => r.device_id === deviceId() && r.user_id === session?.user.id;
  return <>
    <p>Each browser reports when the signed-in planner connects. A closed or offline device shows its last report until it reconnects.</p>
    {error ? <p role="alert" className="text-red-700">Device reports unavailable. Reconnect and refresh.</p> :
      !reports ? <p>Checking devices…</p> : !reports.some(here) && <p>Waiting for this device’s first report.</p>}
    {reports?.map(r => {
      const current = here(r);
      const phase = current ? local.phase : r.phase;
      const pending = current ? local.pending : r.pending;
      const files = current ? local.filesWaiting : r.files;
      const success = current ? local.lastSyncedAt : r.last_success;
      const tone = ['error','conflict'].includes(phase) ? 'bg-red-50 text-red-800' :
        phase === 'idle' && !pending && !files ? 'bg-teal-50 text-teal-900' : 'bg-amber-50 text-amber-900';
      const status = phase === 'idle' ? pending || files ? 'Waiting' : success ? 'Synced' : 'Starting' : fieldLabel(phase);
      return <article key={r.user_id + r.device_id} className="p-3 rounded-xl border border-ios-gray-200 space-y-1 break-words">
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <strong className="text-sm text-teal-950">{r.label}{current && ' (this device)'}</strong>
          <span className={'px-2 py-1 rounded-md font-semibold ' + tone}>{status}</span>
        </div>
        <p>{r.profiles?.full_name || r.profiles?.email || 'Planner user'}</p>
        <div className="pt-1 text-sm font-semibold text-ios-gray-800">{pending} pending {pending === 1 ? 'change' : 'changes'} · {files} {files === 1 ? 'file' : 'files'} waiting</div>
        <p>Last success · {date(success)}</p>
        <p>Reported · {date(r.reported_at)}</p>
        {r.last_error && <p className="text-amber-800">Last issue · {r.last_error}{r.error_at && ' · ' + date(r.error_at)}</p>}
      </article>;
    })}
  </>;
}

// Keyset pagination avoids missing dates when the project count exceeds the API row limit.
async function backupDates() {
  const days = new Set<string>();
  let before = 0;
  while (supabase) {
    let q = supabase.from('planner_versions').select('revision,backup_day')
      .not('backup_day', 'is', null).order('revision', { ascending: false }).limit(500);
    if (before) q = q.lt('revision', before);
    const { data, error } = await q;
    if (error) throw error;
    for (const row of data) days.add(row.backup_day);
    if (data.length < 500) break;
    before = data[data.length - 1].revision;
  }
  return [...days].sort().reverse();
}

function Versions({ daily, refresh }: { daily: boolean; refresh: number }) {
  const [days, setDays] = useState<string[]>();
  const [chosen, setChosen] = useState('');
  const [entity, setEntity] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Version[]>();
  const [error, setError] = useState('');
  const [review, setReview] = useState<Version>();
  const [message, setMessage] = useState('');
  const [update, setUpdate] = useState(0);
  const day = chosen || days?.[0];
  useEffect(() => {
    if (!daily) return;
    let live = true;
    setError('');
    void backupDates().then(values => {
      if (!live) return;
      setDays(values);
      if (!values.includes(chosen)) setChosen('');
    }).catch(() => { if (live) setError('Could not load backup dates. Reconnect and refresh.'); });
    return () => { live = false; };
  }, [daily, refresh]);
  useEffect(() => {
    if (daily && !day) return;
    let live = true;
    setRows(undefined);
    setError('');
    const timer = setTimeout(async () => {
      if (!supabase) return;
      try {
        let query = supabase.from('planner_versions')
          .select('revision,recorded_at,actor_name,entity,record_id,label,operation,fields,backup_day');
        query = daily ? query.eq('backup_day', day) : query.is('backup_day', null);
        if (entity) query = query.eq('entity', entity);
        const term = search.trim().replace(/[%_*]/g,' ');
        if (term) query = query.ilike('label', '%' + term + '%');
        if (daily) query = query.order('label');
        const { data, error } = await query.order('revision', { ascending: false }).range(page * pageSize, (page + 1) * pageSize);
        if (error) throw error;
        if (live) setRows(data as Version[]);
      } catch { if (live) setError('Could not load versions. Reconnect and refresh.'); }
    }, search ? 250 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [daily, day, search, page, entity, refresh, update]);
  if (review) return <RestoreReview key={review.revision} row={review} onClose={result => {
    setReview(undefined);
    setMessage(result || '');
    if (result) setUpdate(n => n + 1);
  }} />;
  return <>
    {daily ? <>
      <p>Daily at 08:05 UTC · 35 days. Pick a date to recover a single synced project or Team member. Local drafts are excluded. Backups store links to uploaded files. Removed uploads stay in private storage for recovery.</p>
      <label className="block font-semibold">Recovery date (UTC)
        <select className={input + ' block w-full mt-1'} value={day || ''} onChange={e => { setChosen(e.target.value); setPage(0); }}>
          {days?.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
    </> : <p>Synced changes from the past 90 days. Review the version saved before an edit or deletion, or the original version on creation.</p>}
    <div className="flex flex-wrap gap-2">
      <input type="search" className={input + ' flex-1 basis-36'} aria-label="Search record name" placeholder="Search record name"
        value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
      <select className={input + ' flex-1 basis-32'} value={entity} aria-label="Record type"
        onChange={e => { setEntity(e.target.value); setPage(0); }}>
        <option value="">All records</option>
        {Object.entries(types).filter(([k]) => !daily || ['projects','team_members'].includes(k))
          .map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </div>
    {message && <p role="status" className="p-2 bg-teal-50 text-teal-900 rounded-lg">{message}</p>}
    {error ? <p role="alert" className="text-red-700">{error}</p> :
      daily && days?.length === 0 ? <p>No daily backups yet.</p> :
      !rows ? <p>Loading versions…</p> : !rows.length && <p>No matching records.</p>}
    {rows?.slice(0,pageSize).map(v => <article key={v.revision} className="flex gap-2 items-center border-t border-ios-gray-200 pt-2.5">
      <div className="min-w-0 flex-1 space-y-1 break-words">
        <p className="font-semibold text-teal-800">{types[v.entity] || fieldLabel(v.entity)} · {action[v.operation]}</p>
        <h4 className="font-bold text-sm text-ios-gray-900">{v.label}</h4>
        <p>{!daily && v.actor_name + ' · '}{date(v.recorded_at)}</p>
        {v.fields.length > 0 && (v.fields.length > 4 ? <details>
          <summary className="cursor-pointer">{v.fields.length} fields</summary>{v.fields.map(fieldLabel).join(', ')}
        </details> : <p>{v.fields.map(fieldLabel).join(', ')}</p>)}
      </div>
      {['projects','team_members'].includes(v.entity) &&
        <button className={button} onClick={() => setReview(v)}>Review</button>}
    </article>)}
    {(page > 0 || (rows?.length || 0) > pageSize) && <div className="flex items-center justify-between">
      <button className={button} disabled={!page} onClick={() => setPage(n => n - 1)}>Previous</button>Page {page + 1}
      <button className={button} disabled={(rows?.length || 0) <= pageSize} onClick={() => setPage(n => n + 1)}>Next</button>
    </div>}
  </>;
}

export function RecoveryCenter() {
  const { state } = useApp();
  const { session } = useAuth();
  const [tab, setTab] = useState<typeof tabs[number]>('Devices');
  const [refresh, setRefresh] = useState(0);
  if (!supabase || !session || state.access.level !== 'admin') return null;
  return <section className="bg-white border border-ios-gray-200 rounded-xl p-3 space-y-3 text-xs text-ios-gray-600 leading-relaxed">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-base font-bold text-teal-950">Sync & recovery</h3>
      <button className={button} onClick={() => setRefresh(n => n + 1)}>Refresh</button>
    </div>
    <div className="bg-ios-gray-100 grid grid-cols-3 p-1 rounded-xl">{tabs.map(t =>
      <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}
        className={'min-h-10 rounded-lg font-semibold ' + (tab === t ? 'bg-white text-teal-900 shadow-sm' : '')}>{t}</button>)}</div>
    {tab === 'Devices' ? <Devices refresh={refresh} /> : <Versions key={tab + refresh} daily={tab === 'Backups'} refresh={refresh} />}
  </section>;
}

function RestoreReview({ row, onClose }: { row: Version; onClose: (message?: string) => void }) {
  const { state } = useApp();
  const { session } = useAuth();
  const team = row.entity === 'team_members';
  const [part, setPart] = useState<Part>(team ? 'team' : 'project');
  const [preview, setPreview] = useState<{ current: Snapshot | null; saved: Snapshot }>();
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const status = useSync();
  const hasDraft = () => team ? Boolean(session && openTeamDraft(session.user.id).draft) : !!state.scheduleDrafts[row.record_id];
  const blocked = restoreBlock(status, !navigator.onLine, hasDraft(), readOutbox().length);
  const changes = preview && changedFields(preview.current, preview.saved, part);

  useEffect(() => {
    let live = true;
    async function load() {
      if (!supabase) return;
      try {
        const [version, current] = await Promise.all([
          supabase.from('planner_versions').select('snapshot').eq('revision', row.revision).single(),
          supabase.from(team ? 'team_members' : 'projects').select('*').eq('id', row.record_id).maybeSingle(),
        ]);
        if (current.error || version.error || version.data?.snapshot?.id !== row.record_id) throw new Error();
        if (live) setPreview({ current: current.data as Snapshot | null, saved: version.data.snapshot });
      } catch { if (live) setError('Could not verify both versions. Reconnect and refresh.'); }
    }
    void load();
    return () => { live = false; };
  }, [row, team]);

  async function restore() {
    setConfirm(false);
    if (!supabase || !session || !preview || state.access.level !== 'admin' || sending.current) return;
    const reason = restoreBlock(getSyncState(), !navigator.onLine, hasDraft(), readOutbox().length);
    if (reason) { setError(reason); return; }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('restore_planner_version', {
        p_revision: row.revision, p_part: part, p_expected: preview.current?.updated_at ?? null,
      });
      if (result.error || result.data !== row.record_id) {
        setError(/changed/i.test(result.error?.message || '') ? 'Record changed since review. Refresh and review the current version.' :
          'Could not verify the restore. Refresh and check History before trying again.');
        return;
      }
      await sync().catch(() => {});
      const after = getSyncState();
      onClose(row.label + ' · ' + parts[part] + ' restored on the server.' +
        (after.phase === 'idle' && !after.pending ? '' : ' Check Sync for the latest copy on this device.'));
    } catch { setError('Connection interrupted. Check History before trying again.'); }
    finally { sending.current = false; setBusy(false); }
  }

  const when = row.operation === 'daily' ? 'Daily backup' : row.operation === 'insert' ? 'At creation' : 'Before this change';
  return <div className="space-y-3 break-words">
    <button disabled={busy} className={button} onClick={() => onClose()}>← Back to versions</button>
    <h4 className="font-bold text-base text-teal-950">{row.label}</h4>
    <p>{when} · {date(row.recorded_at)} · {row.actor_name}</p>
    {error && <p role="alert" className="text-red-800">{error}</p>}
    {!preview && !error && <p>Checking current version…</p>}
    {preview && <>
      {preview.current && !team ? <label className="block font-semibold">What to restore
        <select className={input + ' block w-full mt-1'} disabled={busy} value={part} onChange={e => setPart(e.target.value as Part)}>
          {(['project','schedule','inventory'] as const).map(k => <option key={k} value={k}>{parts[k]}</option>)}
        </select>
      </label> : <strong>{preview.current ? parts[part] : 'Recreate deleted record'}</strong>}
      <div className="grid grid-cols-2 gap-2">
        {[preview.current,preview.saved].map((data,i) => <div className={'rounded-xl p-2 ' + (i ? 'bg-teal-50' : 'bg-ios-gray-100')} key={i}>
          <h5 className="font-semibold text-sm text-teal-950">{i ? 'Saved version' : 'Current'}</h5>
          {data && <p className="mb-1">{date(data.updated_at)}</p>}
          {previewLines(data, part).map((text,j) => <div key={j}>{text}</div>)}
        </div>)}
      </div>
      <p>{scope[part]}</p>
      {changes?.length ? <p><strong>Fields affected</strong> · {changes.join(', ')}</p> : <p>No differences in this selection.</p>}
      {blocked && <p className="text-amber-900" role="status">{blocked}</p>}
      <button className="w-full rounded-xl min-h-11 px-3 bg-teal-700 disabled:opacity-50 text-white text-sm font-semibold"
        disabled={busy || !!blocked || !changes?.length} onClick={() => setConfirm(true)}>
        {busy ? 'Restoring…' : 'Restore selected version'}
      </button>
      {confirm && <ConfirmSheet title={'Restore ' + row.label + '?'} confirmLabel="Restore for all devices"
        message={parts[part] + ' · ' + when + ' · ' + date(row.recorded_at) + '. ' +
          (preview.current ? scope[part] : 'Recreates this record.') + ' All devices will receive the change on sync.'}
        onConfirm={() => void restore()} onClose={() => setConfirm(false)} />}
    </>}
  </div>;
}
