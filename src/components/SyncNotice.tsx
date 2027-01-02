import { sync } from '../lib/sync/engine';
import { syncSummary, useSync } from '../lib/sync/useSync';
import { useApp } from '../store/AppContext';

/** Field staff may only have the device's last saved copy on move day. */
export function SyncNotice() {
  const { state } = useApp();
  const connection = useSync();
  const { phase, pending, filesWaiting, lastSyncedAt } = connection;
  if (phase === 'off' || phase === 'offline' || ((phase === 'idle' || phase === 'syncing') && !pending && !filesWaiting)) return null;
  const manual = phase === 'conflict' || phase === 'unlinked';
  const needsAttention = manual || phase === 'error';
  const last = lastSyncedAt && new Date(lastSyncedAt);
  const info = [
    pending && pending + (pending === 1 ? ' change' : ' changes') + ' waiting',
    filesWaiting && filesWaiting + (filesWaiting === 1 ? ' file' : ' files') + ' waiting',
    manual ? state.access.level === 'admin' ? 'Review Settings → Access → Sync.' : 'Ask an admin to review sync.' :
      needsAttention && 'Other devices may show different details.',
    last && Number.isFinite(last.getTime()) && 'Last sync ' + last.toLocaleString(undefined, {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}),
  ].filter(Boolean);
  return (
    <aside className={'px-3 py-2 flex gap-2 justify-between items-center text-xs rounded-xl ' +
      (needsAttention ? 'bg-amber-50 text-amber-950 border border-amber-200' : 'bg-teal-50 text-teal-900')}>
      <div role="status">
        <strong className="block text-sm">{phase === 'idle' ? 'Waiting to sync' : syncSummary(connection)}</strong>
        {info.join(' · ')}
      </div>
      {!manual && phase !== 'syncing' && <button className="min-h-11 px-2 shrink-0 underline font-semibold" type="button"
        onClick={() => void sync()}>{needsAttention ? 'Retry sync' : 'Sync now'}</button>}
    </aside>
  );
}
