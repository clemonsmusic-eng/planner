import type { ProjectDocuments, ScheduleResult, TeamMember } from '../types';
import type { SyncState } from './sync/engine';
import { temporaryAvailabilityLines } from './teamComparison';
import { equal } from './sameStoredValue';

export type Part = 'project' | 'schedule' | 'inventory' | 'team';
export const parts = { project: 'Whole project', schedule: 'Schedule only', inventory: 'Inventory only', team: 'Team member' };
export const scope = {
  project: 'Replaces inputs, schedule, checklist and documents for this project.',
  schedule: 'Replaces the published schedule, shift edits, notes and date overrides. Project targets stay as they are.',
  inventory: 'Replaces Initial and Final, room dimensions and item photos. Floor plan files stay as they are.',
  team: 'Restores this person’s Team record. Sign-in access stays unchanged.',
};
export type Snapshot = {
  id: string;
  updated_at: string;
  inputs?: Record<string, unknown>;
  schedule?: ScheduleResult | null;
  documents?: ProjectDocuments | null;
  name?: string;
  min_hours_per_week?: number;
  max_hours_per_week?: number;
  time_off?: unknown[];
  availability?: TeamMember['availability'];
  [key: string]: unknown;
};
export type Version = {
  revision: number;
  recorded_at: string;
  actor_name: string;
  entity: string;
  record_id: string;
  label: string;
  operation: 'daily' | 'restore' | 'insert' | 'update' | 'delete';
  fields: string[];
  backup_day: string | null;
};

function count(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's');
}

export function previewLines(data: Snapshot | null, part: Part): string[] {
  if (!data) return ['Deleted'];
  if (part === 'team') {
    const temporary = temporaryAvailabilityLines(data.availability);
    return [data.name ?? '', (data.min_hours_per_week ?? 0) + '–' + (data.max_hours_per_week ?? '∞') + ' hours/week',
      count(data.time_off?.length ?? 0, 'time off period'), count(temporary.length, 'temporary change'), ...temporary];
  }
  const days = data.schedule?.days ?? [];
  const final = data.documents?.finalInventory;
  const lines: string[] = [];
  if (part === 'project') lines.push(String(data.inputs?.projectName || data.inputs?.clientName || 'Project'));
  if (part !== 'inventory') {
    lines.push(days.length ? count(days.reduce((n,d) => n + (d.entries?.length ?? 0), 0), 'shift') + ' over ' + count(days.length, 'day') : 'No shifts');
    if (days.length) lines.push([days[0].date, days[days.length - 1].date].filter((v,i,a) => a.indexOf(v) === i).join(' – '));
  }
  if (part !== 'schedule') {
    lines.push(count(data.documents?.furniture?.length ?? 0, 'initial item'),
      final ? count(final.items?.length ?? 0, 'final item') : 'Final inventory unstarted');
  }
  return lines;
}

const scheduleKeys = ['phaseDateMoves','shiftEdits','addedShifts','removedShifts','shiftNotes','shiftStartTimes','dateOverrides'];
export function scopeFields(data: Snapshot | null, part: Part) {
  if (!data) return {};
  const docs = data.documents;
  const fields: Record<string, unknown> = {};
  if (part === 'team') {
    for (const k of ['name','phase_roles','min_hours_per_week','max_hours_per_week','is_priority','experience','time_off','sort_order']) fields[k] = data[k];
    const { overrides = [], ...weekly } = data.availability ?? {};
    fields.availability = weekly;
    fields.temporary_availability = overrides;
  } else if (part === 'project') {
    Object.assign(fields, data.inputs, { schedule: data.schedule, checklist: data.checklist, documents: docs });
  } else if (part === 'schedule') {
    for (const k of scheduleKeys) fields[k] = data.inputs?.[k];
    fields.schedule = data.schedule;
  } else {
    fields.furniture = docs?.furniture;
    fields.finalInventory = docs?.finalInventory;
    fields.roomDimensions = docs?.roomDimensions;
    fields.itemPhotos = docs?.photos?.Inventory?.filter(photo => photo.inventoryItemId) ?? [];
  }
  return fields;
}

export function fieldLabel(key: string) {
  if (key === 'furniture' || key === 'documents.furniture') return 'Initial inventory';
  return key.replace(/^(inputs|documents)\./,'').replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2')
    .replace(/^./, c => c.toUpperCase());
}
export function changedFields(current: Snapshot | null, saved: Snapshot, part: Part) {
  const a = scopeFields(current, part), b = scopeFields(saved, part);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter(k => !equal(a[k], b[k])).map(fieldLabel);
}

export function restoreBlock(state: SyncState, offline: boolean, draft: boolean, queue: number) {
  if (draft) return 'Finish or discard your local draft before restoring this record.';
  if (offline || state.phase === 'offline') return 'Reconnect before restoring.';
  if (state.phase !== 'idle' || state.pending || state.conflicts.length || state.filesWaiting || queue || state.teamError)
    return 'Finish syncing and resolve any conflicts before restoring.';
  return '';
}

export function deviceLabel(agent: string, id: string) {
  const device = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' :
    /Macintosh/.test(agent) ? 'Mac' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : 'Computer';
  const browser = /Edg/.test(agent) ? 'Edge' : /Chrome|CriOS/.test(agent) ? 'Chrome' :
    /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Safari/.test(agent) ? 'Safari' : 'App';
  return [device, browser, id.slice(0,4).toUpperCase()].join(' · ');
}

// Only send categories to the device dashboard. A database error can contain client details.
export function deviceError(state: SyncState): string | null {
  if (state.phase === 'offline') return 'Could not reach the server';
  if (state.phase === 'conflict') return 'Conflicting edits need review';
  if (state.phase !== 'error' && !state.teamError) return null;
  const detail = state.teamError || state.error || '';
  const prefix = state.teamError ? 'Team · ' : '';
  if (/quota|storage is full/i.test(detail)) return prefix + 'Device storage full';
  if (/sign.in|jwt|expired/i.test(detail)) return prefix + 'Sign in again';
  if (/permission|refused|access|security/i.test(detail)) return prefix + 'Access denied';
  return prefix + 'Sync failed. Check this device for details.';
}
