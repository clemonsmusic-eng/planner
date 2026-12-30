import type { AppState, Project, ProjectInputs } from '../types';
import { planningKeys } from './scheduleTransactions';

type Drafts = AppState['scheduleDrafts'];
type Snapshot = { schedule: Project['schedule']; inputs: Partial<ProjectInputs> };
type StoredDraft = { base: Snapshot; edited: Snapshot };

// Leave documents, contact details, logged hours and checklist out of the cache.
// Restoring missing keys as undefined matters when a draft clears an override.
function snapshot({ inputs, schedule }: Project): Snapshot {
  return { inputs: Object.fromEntries(planningKeys.map(k => [k, inputs[k]])), schedule };
}

function restore(p: Project, data: Snapshot): Project {
  const inputs = { ...p.inputs };
  for (const key of planningKeys) Object.assign(inputs, { [key]: data.inputs[key] });
  return { ...p, inputs, schedule: data.schedule };
}

function valid(value: Snapshot) {
  return value?.inputs && (value.schedule === null || (Array.isArray(value.schedule?.days) &&
    value.schedule.days.every(day => typeof day?.date === 'string' && Array.isArray(day.entries) &&
      day.entries.every(e => typeof e?.id === 'string' && typeof e.phaseId === 'string'))));
}

/** Kept outside the synced project store and scoped to the signed-in account. */
export function openScheduleDrafts(owner: string) {
  const key = 'st-planner-schedule-drafts-v1:' + owner;
  let previous: string | null = null;
  const pending = new Map<string, StoredDraft>();
  try {
    previous = localStorage.getItem(key);
    const data: Record<string, StoredDraft> = previous ? JSON.parse(previous) : {};
    for (const [id, record] of Object.entries(data)) {
      if (valid(record?.base) && valid(record.edited) && record.edited.schedule) pending.set(id, record);
    }
  } catch { /* Storage may be disabled on a managed device. */ }

  // Some projects first arrive with the initial pull. Keep those snapshots
  // until their project arrives, even when another draft is edited meanwhile.
  function take(projects: Project[]): Drafts {
    const drafts: Drafts = {};
    for (const project of projects) {
      const item = pending.get(project.id);
      if (!item) continue;
      drafts[project.id] = { base: restore(project, item.base), edited: restore(project, item.edited) };
      pending.delete(project.id);
    }
    return drafts;
  }

  function write(drafts: Drafts) {
    try {
      if (localStorage.getItem(key) !== previous) return false;
      const records = new Map(pending);
      for (const [id, {base, edited}] of Object.entries(drafts)) {
        records.set(id, { base: snapshot(base), edited: snapshot(edited) });
      }
      const value = records.size ? JSON.stringify(Object.fromEntries(records)) : null;
      if (value !== previous) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
        previous = value;
      }
      return true;
    } catch {
      return false;
    }
  }
  function changedElsewhere(ids: string[]) {
    try {
      const current = localStorage.getItem(key);
      if (current === previous) return false;
      const before = JSON.parse(previous ?? '{}');
      const after = JSON.parse(current ?? '{}');
      return ids.some(id => JSON.stringify(before[id]) !== JSON.stringify(after[id]));
    } catch {
      return false;
    }
  }
  return { take, write, changedElsewhere };
}
