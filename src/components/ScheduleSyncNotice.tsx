import { isRemoteEnabled } from '../lib/supabase';
import { sync } from '../lib/sync/engine';
import { readOutbox } from '../lib/sync/outbox';
import { useSync } from '../lib/sync/useSync';
import { useApp } from '../store/AppContext';

/** Publication starts an immediate sync, but a disconnected device can only queue it. */
export function ScheduleSyncNotice() {
  const { state, scheduleDraftsStored } = useApp();
  const { phase, conflicts } = useSync();
  const current = (id: string) => state.activeTab !== 'schedule' || id === state.activeProjectId;
  const clash = conflicts.some(c => c.entity === 'projects' && current(c.id));
  const waiting = isRemoteEnabled && readOutbox().some(p => p.entity === 'projects' && current(p.id));
  const unlinked = isRemoteEnabled && phase === 'unlinked';
  const draftWarning = state.activeTab !== 'schedule' && !scheduleDraftsStored && Object.keys(state.scheduleDrafts).length > 0;
  const issue = draftWarning || unlinked || clash || phase === 'offline' || phase === 'error';
  if (!draftWarning && !clash && !unlinked && !waiting) return null;
  const message = draftWarning ? 'Draft storage unavailable or changed in another tab. Keep this window open.'
    : unlinked ? 'To publish from this device, connect it in Settings → Access → Sync.'
    : clash ? 'Project versions differ. Review the conflict in Settings → Access → Sync.'
    : 'Project changes are waiting for sync. Other devices may still show the previous schedule.';
  return (
    <div className={'flex items-center gap-3 px-4 text-xs ' + (issue ? 'bg-amber-50 text-amber-900' : 'bg-teal-50 text-teal-800')}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <span role="status" className="py-2.5 flex-1">{message}</span>
      {waiting && !clash && !unlinked && phase !== 'syncing' && (
        <button type="button" className="font-semibold min-h-[44px] underline" onClick={() => void sync()}>Retry sync</button>
      )}
    </div>
  );
}
