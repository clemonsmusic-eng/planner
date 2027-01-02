import { useSyncExternalStore } from 'react';
import { getSyncState, subscribe, type SyncState } from './engine';

// Saving an attachment can enqueue a sync during the project reducer.
// Keep the queue synchronous, but notify React after the current render.
function subscribeToStatus(notify: () => void) {
  return subscribe(() => queueMicrotask(notify));
}

export function useSync(): SyncState {
  return useSyncExternalStore(subscribeToStatus, getSyncState);
}

/** One short line for a status pill: what is happening, in the user's terms. */
export function syncSummary(state: SyncState): string {
  switch (state.phase) {
    case 'off': return 'Not syncing';
    case 'syncing': return 'Syncing…';
    case 'offline':
      return state.pending > 0
        ? `Offline · ${state.pending} change${state.pending === 1 ? '' : 's'} waiting`
        : 'Offline';
    case 'conflict': return 'Needs your decision';
    case 'error': return 'Sync problem';
    case 'unlinked': return 'This device is not joined yet';
    case 'idle':
      if (state.pending > 0) return `${state.pending} change${state.pending === 1 ? '' : 's'} to send`;
      return state.lastSyncedAt
        ? `Up to date · ${new Date(state.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
        : 'Up to date';
  }
}
