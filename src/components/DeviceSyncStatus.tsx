import { useEffect, useState } from 'react';
import { deviceError, deviceLabel } from '../lib/recovery';
import { supabase } from '../lib/supabase';
import { useSync } from '../lib/sync/useSync';
import { useAuth } from '../store/AuthContext';

const deviceKey = 'st-planner-device-id';
let cachedId: string;
export function deviceId() {
  if (!cachedId) {
    try { cachedId = localStorage.getItem(deviceKey) || ''; } catch { /* session-only ID */ }
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cachedId)) {
      cachedId = crypto.randomUUID();
      try { localStorage.setItem(deviceKey, cachedId); } catch { /* session-only ID */ }
    }
  }
  return cachedId;
}

function previousError(key: string): { last_error: string | null; error_at: string | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (typeof saved?.last_error === 'string' && Number.isFinite(Date.parse(saved.error_at))) {
      return { last_error: saved.last_error.slice(0, 250) as string, error_at: saved.error_at as string };
    }
  } catch { /* An unavailable history never blocks a new status. */ }
  return { last_error: null, error_at: null };
}

// Send directly, outside the data outbox. A status report must never trigger a sync loop.
let reporting = Promise.resolve();
export function DeviceSyncStatus() {
  const { session } = useAuth();
  const user = session?.user.id;
  const status = useSync();
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    return () => {
      window.removeEventListener('online', change);
      window.removeEventListener('offline', change);
    };
  }, []);
  useEffect(() => {
    const client = supabase;
    if (!user || !client || status.phase === 'off') return;
    const id = deviceId();
    const key = 'st-planner-device-error:' + user;
    const error = online ? deviceError(status) : 'Offline';
    const history = error ? { last_error: error, error_at: new Date().toISOString() } : previousError(key);
    if (error) {
      try { localStorage.setItem(key, JSON.stringify(history)); } catch { /* best effort */ }
    }
    if (!online) return;
    const row = {
      user_id: user, device_id: id, label: deviceLabel(navigator.userAgent, id),
      phase: status.phase, pending: status.pending, files: status.filesWaiting,
      last_success: status.lastSyncedAt, ...history,
    };
    let live = true;
    const timer = window.setTimeout(() => {
      reporting = reporting.then(async () => {
        if (!live) return;
        const result = await client.from('planner_devices').upsert(row, { onConflict: 'user_id,device_id' });
        if (!result.error && live) window.dispatchEvent(new Event('planner-device-reported'));
      }).catch(() => { /* Retry on the next sync, including after reconnect. */ });
    }, status.phase === 'syncing' ? 1800 : 300);
    return () => { live = false; clearTimeout(timer); };
  }, [user, online, status]);
  if (online && status.phase !== 'offline') return null;
  const waiting = status.pending + status.filesWaiting;
  return <aside role="status" className="shrink-0 bg-amber-100 text-amber-950 text-xs text-center py-2 px-4 border-b border-amber-300"
    style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
    <strong>Offline</strong> · {waiting ? waiting + ' waiting to sync' : 'Other devices may have newer changes'}
  </aside>;
}
