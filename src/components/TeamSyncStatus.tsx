import { useEffect, useState } from 'react';
import { hasLocalRoster } from '../lib/storage';
import { ReviewLocalTeam } from './ReviewLocalTeam';
import { isRemoteEnabled } from '../lib/supabase';
import { isAdopted, refreshTeam } from '../lib/sync/engine';
import { useSync } from '../lib/sync/useSync';

export function TeamSyncStatus({ dirty }: { dirty: boolean }) {
  const [review, setReview] = useState(false);
  const { phase, teamStatus, teamCheckedAt, teamError } = useSync();
  const linked = isRemoteEnabled && isAdopted() && phase !== 'off';
  useEffect(() => {
    if (!linked) return;
    void refreshTeam();
    // A foreground phone may keep this view open even without a live socket.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshTeam();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [linked]);

  const failed = teamStatus === 'failed';
  const conflict = teamStatus === 'conflict';
  const busy = teamStatus === 'checking' || (teamStatus === 'waiting' && phase === 'syncing');
  const warning = failed || conflict || !linked;
  const checked = teamCheckedAt && new Date(teamCheckedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const status = !isRemoteEnabled ? 'This device only'
    : !linked ? 'This device is not joined. Team edits stay here. Review Settings → Access → Sync before replacing any data.'
    : conflict ? 'Team changed on two devices. Review both copies in Settings → Access → Sync.'
    : failed ? 'Team sync incomplete. ' + (teamError || 'Check the connection and try again.')
    : teamStatus === 'waiting' ? 'Saved on this device · Waiting for upload'
    : dirty ? 'Unsaved edits · Save to sync'
    : teamStatus === 'confirmed' && checked ? 'Team synced · ' + checked
    : 'Checking the shared roster…';

  return (
    <div className={'flex items-center gap-2 px-4 py-1 border-b border-ios-gray-200 text-xs ' +
      (warning ? 'bg-amber-50 text-amber-900' : 'bg-teal-50 text-teal-800')}>
      <p className="flex-1 min-w-0 py-1.5 break-words" role="status">{status}</p>
      {!linked && isRemoteEnabled && !dirty && hasLocalRoster() && phase !== 'off' && (
        <button className="shrink-0 min-h-[44px] font-semibold underline" onClick={() => setReview(true)}>Review edits</button>
      )}
      {review && !linked && <ReviewLocalTeam onClose={() => setReview(false)} />}
      {linked && !dirty && !conflict && (
        <button type="button" onClick={() => void refreshTeam()} disabled={busy}
          className="shrink-0 min-h-[40px] font-semibold px-1 underline underline-offset-2 disabled:no-underline">
          {busy ? 'Syncing…' : failed ? 'Retry sync' : 'Sync now'}
        </button>
      )}
    </div>
  );
}
