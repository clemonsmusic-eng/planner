import { sameRoster } from '../teamDraft';
import type { TeamMember } from '../../types';
import { flushStorage } from '../durableStorage';
import { supabase } from '../supabase';
import { observeSaves } from '../storage';
import { ENTITIES, entityByKey, type Entity } from './entities';
import {
  clearBaseline, dequeue, enqueue, getBaseline,
  readOutbox, setBaseline, setBaselines, type Pending,
} from './outbox';
import { errorDetail, errorSummary } from './errors';
import { countOutstanding, sweepFiles } from '../fileStore';
import { loadProjects, loadCrmContacts } from '../storage';

/**
 * Keeping this device and the server in step.
 *
 * The shape is local-first and stays that way. Every read the app makes still
 * comes out of local storage, so the app opens and works with no signal
 * exactly as it did before; the engine's whole job is to push what changed up
 * and bring what changed down. Nothing here is on the path between a tap and
 * the screen updating.
 *
 * Order matters: push before pull, always. Draining first means the pull can
 * replace local wholesale without merge logic, because by then anything local
 * worth keeping has already been sent — or has stopped the push and is waiting
 * on the person to say what to do about it.
 */

export type SyncPhase =
  | 'off'
  /** Signed in, but this device has not yet been joined to the server. */
  | 'unlinked'
  | 'idle' | 'syncing' | 'offline' | 'error' | 'conflict';

export interface Conflict {
  entity: string;
  id: string;
  label: string;
  /** What this device holds, and what the server holds, for the sheet to show. */
  revision?: string;
  op?: Pending['op'];
  serverVersion?: string;
  serverPosition?: number;
  mine: unknown;
  theirs: unknown;
  describe: { mine: string; theirs: string };
}

const TEAM = 'teamMembers';
const primaryKey = (entity: string) => entity === 'appSettings' ? 'key' : 'id';
// Multiple devices may create or update the same occurrence while offline.
const protectWorkflow = (entity: string, id: string) =>
  entity === 'crmContacts' || entity === 'crmRelationships' || entity === 'automationRecords' ||
  (entity === 'appSettings' && (id === 'automation_rules' || id.startsWith('community_group/')));
type TeamStatus = 'waiting' | 'checking' | 'confirmed' | 'failed' | 'conflict' | 'unknown';

export interface SyncState {
  teamStatus: TeamStatus;
  teamCheckedAt: string | null;
  teamError: string | null;
  phase: SyncPhase;
  pending: number;
  lastSyncedAt: string | null;
  error: string | null;
  /** What the database actually said, kept for when the summary is not enough. */
  errorDetail: string | null;
  conflicts: Conflict[];
  /** Files held on this device that the bucket has not got yet. */
  filesWaiting: number;
}

type Listener = (state: SyncState) => void;

const LAST_SYNC_KEY = 'st-planner-sync-last';
const ADOPTED_KEY = 'st-planner-sync-adopted';

/**
 * Whether this device has been joined to the server yet.
 *
 * The guard that stops the worst thing this engine could do. A pull replaces
 * local storage wholesale, which is safe once the two are in step and
 * catastrophic before: a device holding a year of projects, syncing for the
 * first time against a server that is still empty, would pull nothing over all
 * of it and call that success. So the first move is never automatic — somebody
 * says whether this device seeds the server or takes its copy from it, and
 * only then does anything sync on its own.
 */
export const isAdopted = (): boolean => localStorage.getItem(ADOPTED_KEY) === 'yes';

function markAdopted(): void {
  localStorage.setItem(ADOPTED_KEY, 'yes');
}

let state: SyncState = {
  teamStatus: 'unknown',
  teamCheckedAt: null,
  teamError: null,
  phase: 'off',
  pending: 0,
  lastSyncedAt: null,
  error: null,
  errorDetail: null,
  conflicts: [],
  filesWaiting: 0,
};

const listeners = new Set<Listener>();

function emit(next: Partial<SyncState>) {
  state = { ...state, ...next };
  for (const l of listeners) l(state);
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

export const getSyncState = (): SyncState => state;

/** Called after a pull so the app can re-read local storage into React state. */
type PullHandler = (scope?: 'team') => void;
let onPulled: PullHandler | null = null;
export function onRemoteChange(fn: PullHandler | null): void {
  onPulled = fn;
}

// ─── What changed here ───────────────────────────────────────────────────────

/**
 * The last collection we saw for each entity, so a save can be diffed without
 * re-parsing local storage on every keystroke-adjacent write.
 */
const snapshots = new Map<string, Map<string, string>>();

const fingerprint = (entity: Entity, items: unknown[]) =>
  new Map(items.map((item, i) => [entity.id(item), JSON.stringify(entity.toRow(item, i))]));

function seedSnapshots() {
  for (const entity of ENTITIES) snapshots.set(entity.key, fingerprint(entity, entity.load()));
}

/** Work out what a save actually changed, and queue only that. */
function recordSave(key: string, after: unknown) {
  const entity = entityByKey.get(key);
  if (!entity) return;
  // appSettings is written one setting at a time, so the save hands us a value
  // rather than the collection; re-read it whole instead of trusting the arg.
  const items = key === 'appSettings' ? entity.load() : (after as unknown[]);
  const next = fingerprint(entity, items);
  const prev = snapshots.get(key) ?? new Map();

  const changes: Omit<Pending, 'at'>[] = [];
  for (const [id, row] of next) {
    if (prev.get(id) !== row) changes.push({ entity: key, id, op: 'upsert' });
  }
  for (const id of prev.keys()) {
    if (!next.has(id)) changes.push({ entity: key, id, op: 'delete' });
  }

  snapshots.set(key, next);
  if (changes.length === 0) return;
  enqueue(changes);
  if (key === TEAM) {
    // Save is an explicit user action. Don't rely on a timer that a closed
    // laptop or a backgrounded phone can suspend before the first request.
    teamRead++;
    emit({ pending: readOutbox().length, teamStatus: 'waiting', teamError: null });
    queueMicrotask(() => { void sync(); });
  } else {
    emit({ pending: readOutbox().length });
    schedulePush();
  }
}

// ─── Pushing ─────────────────────────────────────────────────────────────────

/** A short settle, so a burst of edits leaves as one round of writes. */
let pushTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { void sync(); }, 1200);
}

async function pushOne(pending: Pending): Promise<Conflict | null> {
  const entity = entityByKey.get(pending.entity);
  if (!entity || !supabase) throw new Error('Cannot upload this kind of change.');

  const baseline = getBaseline(pending.entity, pending.id);
  if (pending.op === 'delete') {
    const request = supabase.from(entity.table).delete().eq(primaryKey(entity.key), pending.id);
    if (pending.entity !== TEAM && pending.entity !== 'projects' && pending.entity !== 'crmContacts') {
      const { error } = await request;
      if (error) throw error;
      return null;
    }
    if (!baseline) {
      // A new record removed offline may never have reached the server.
      const clash = await readConflict(entity, pending, null);
      return clash.theirs ? clash : null;
    }
    const { data, error } = await request.eq('updated_at', baseline).select('id');
    if (error) throw error;
    if (!data?.length) {
      const conflict = await readConflict(entity, pending, null);
      if (conflict.theirs) return conflict;
    }
    setBaseline(pending.entity, pending.id, undefined);
    return null;
  }

  const items = entity.load();
  const index = items.findIndex((i) => entity.id(i) === pending.id);
  // Queued, then deleted before it was ever sent. Nothing to do.
  if (index < 0) {
    if (pending.entity === TEAM) throw new Error('The saved team member could not be read. Check this device before retrying.');
    return null;
  }
  const item = items[index];
  const row = entity.toRow(item, index);

  /*
   * Where a row carries a version, the update is conditional on the server
   * still holding the one we started from. Zero rows back means somebody else
   * moved it, which is the conflict — reported rather than resolved, because
   * only the person who made both edits knows which one matters.
   */
  if ((entity.version || protectWorkflow(entity.key, pending.id)) && baseline) {
    const { data, error } = await supabase
      .from(entity.table)
      .update(row)
      .eq(primaryKey(entity.key), pending.id)
      .eq('updated_at', baseline)
      .select('*');
    if (error) throw error;
    if (data && data.length > 0) {
      if ((pending.entity === TEAM || protectWorkflow(entity.key, pending.id)) && !data[0].updated_at) {
        throw new Error('Missing save confirmation.');
      }
      setBaseline(pending.entity, pending.id, (data[0] as any).updated_at);
      return null;
    }
    return checkRetry(entity, pending, item, index);
  }

  // Deterministic IDs can be created independently on two offline devices.
  const insertOnly = pending.entity === TEAM || protectWorkflow(entity.key, pending.id);
  const table = supabase.from(entity.table);
  const { data, error } = await (insertOnly ? table.insert(row) : table.upsert(row)).select('*');
  if (insertOnly && error?.code === '23505') return checkRetry(entity, pending, item, index);
  if (error) throw error;
  if (insertOnly && !data?.[0]?.updated_at) {
    throw new Error('The server did not confirm the save. The change is still on this device.');
  }
  if (data && data[0]) {
    setBaseline(pending.entity, pending.id, (data[0] as any).updated_at);
  }
  return null;
}

async function checkRetry(entity: Entity, pending: Pending, item: unknown, index: number) {
  const clash = await readConflict(entity, pending, item);
  if (clash.theirs && protectWorkflow(entity.key, pending.id)) {
    const comparable = (value: unknown) => JSON.stringify(entity.toRow(value, index), (key, part) =>
      key === 'updated_at' ? undefined : part && typeof part === 'object' && !Array.isArray(part)
        ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => a.localeCompare(b))) : part);
    if (comparable(item) === comparable(clash.theirs)) {
      setBaseline(entity.key, pending.id, clash.serverVersion);
      return null;
    }
  }
  // Server committed but the response was lost. Treat an exact retry as
  // successful, including the person's position in the roster.
  if (pending.entity === TEAM && clash.theirs && clash.serverPosition === index &&
      sameRoster([item as TeamMember], [clash.theirs as TeamMember])) {
    setBaseline(TEAM, pending.id, clash.serverVersion);
    return null;
  }
  return clash;
}

async function readConflict(entity: Entity, pending: Pending, mine: unknown): Promise<Conflict> {
  const { data, error } = await supabase!.from(entity.table).select('*').eq(primaryKey(entity.key), pending.id).maybeSingle();
  if (error) throw error;
  const theirs = data ? entity.fromRow(data) : null;
  return {
    entity: pending.entity, id: pending.id, label: entity.label, revision: pending.revision,
    op: pending.op, serverVersion: data?.updated_at, serverPosition: data?.sort_order, mine, theirs,
    describe: describe(entity, mine, theirs),
  };
}

/** A line each for the two sides of a conflict, so the sheet can label them. */
function describe(entity: Entity, mine: any, theirs: any): { mine: string; theirs: string } {
  const line = (v: any) => {
    if (!v) return 'Deleted';
    if (entity.key === 'appSettings' && v.key?.startsWith('community_group/')) {
      const contacts = loadCrmContacts();
      const office = contacts.find(c => c.id === v.value?.id);
      const lead = contacts.find(c => c.id === v.value?.coordinatorId);
      return [office?.company || office?.name || 'Community', lead?.name || lead?.company || 'No coordinator',
        (v.value?.members?.length ?? 0) + ' assigned roles'].join(' · ');
    }
    if (entity.key === 'appSettings' && v.key === 'automation_rules') {
      return 'Automation rules · ' + (v.value?.custom?.length ?? 0) + ' custom · ' +
        (v.value?.disabled?.length ?? 0) + ' disabled · ' + v.value?.horizon + ' days ahead';
    }
    const name = v.inputs?.clientName ?? v.name ?? v.company ??
      (entity.key === 'automationRecords' ? [v.label, v.status, v.until].filter(Boolean).join(' · ') :
       entity.key === 'crmRelationships' ? [entity.label, v.status, v.followUpDate, v.activities?.length + ' activities'].filter(Boolean).join(' · ') :
       entity.label);
    const when = v.updatedAt ? new Date(v.updatedAt).toLocaleString() : '';
    return when ? `${name} · edited ${when}` : String(name);
  };
  return { mine: line(mine), theirs: line(theirs) };
}

// ─── Pulling ─────────────────────────────────────────────────────────────────

let generation = 0;
let unlinkedEdits = 0;

// Keep roster reads independent of unrelated project conflicts and file
// transfers. A later save, a newer request, or a sign-out invalidates the read.
let teamRead = 0;
const teamWaiting = () => readOutbox().some((entry) => entry.entity === TEAM);

async function pullTeam(session: number) {
  const entity = entityByKey.get(TEAM);
  if (!supabase || !entity || session !== generation || !isAdopted() || teamWaiting()) return;
  const ticket = ++teamRead;
  const before = JSON.stringify(entity.load());
  emit({ teamStatus: 'checking', teamError: null });
  try {
    const { data, error } = await supabase.from(entity.table).select('*').order('sort_order', { ascending: true });
    if (ticket !== teamRead || session !== generation) return;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('The server did not return a roster.');
    if (teamWaiting() || before !== JSON.stringify(entity.load())) {
      emit({ teamStatus: 'waiting' });
      schedulePush();
      return;
    }
    entity.applyLocal(data.map((r) => entity.fromRow(r)));
    setBaselines(data.map(r => ({ entity: TEAM, id: String(r.id), version: r.updated_at })));
    flushStorage();
    const current = entity.load();
    snapshots.set(TEAM, fingerprint(entity, current));
    // Another browser window may already have written this exact roster
    // to storage while this window still displays an older React snapshot.
    onPulled?.('team');
    emit({ teamStatus: 'confirmed', teamCheckedAt: new Date().toISOString(), teamError: null });
  } catch (error) {
    if (session !== generation || ticket !== teamRead) return;
    emit({ teamStatus: 'failed', teamError: errorSummary(error) });
    throw error;
  }
}

/** A cheap refresh on Team entry and while the roster is visible. */
export async function refreshTeam() {
  if (!supabase || state.phase === 'off' || !isAdopted()) return;
  if (teamWaiting()) {
    if (state.teamStatus !== 'conflict') return sync();
    return;
  }
  // A regular sync may also request this row set. Only the newest response applies.
  await pullTeam(generation).catch(() => { /* the roster status shows the failure */ });
}

async function pullAll(session: number, joining = false): Promise<boolean> {
  if (!supabase) return false;
  const edits = unlinkedEdits;
  const staged: (() => void)[] = [];
  for (const entity of ENTITIES) {
    if (!joining && entity.key === TEAM) continue;
    // Only the collections the user reorders carry a sort column; asking for
    // it on the others is a 400, not an ignored hint.
    const rows: Record<string, any>[] = [];
    if (['crmContacts', 'crmRelationships', 'automationRecords', 'appSettings'].includes(entity.key)) {
      // Do not silently truncate decisions or contact history at the API row cap.
      // Page by primary key so edits to earlier pages don't shift later offsets.
      const pageSize = 500;
      const column = primaryKey(entity.key);
      while (true) {
        let page = supabase.from(entity.table).select('*').order(column).limit(pageSize);
        if (rows.length) page = page.gt(column, rows[rows.length - 1][column]);
        const { data, error } = await page;
        if (error) throw error;
        rows.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
      }
    } else {
      const query = supabase.from(entity.table).select('*');
      const { data, error } = await (entity.ordered
        ? query.order('sort_order', { ascending: true })
        : query);
      if (error) throw error;
      rows.push(...(data ?? []));
    }
    const items = rows.map(r => entity.fromRow(r));
    staged.push(() => {
      entity.applyLocal(items);
      setBaselines(rows.map(r => ({ entity: entity.key, id: String(r[primaryKey(entity.key)]), version: r.updated_at })));
    });
  }
  // No awaits between the last queue check and applying the complete snapshot.
  if (session !== generation || edits !== unlinkedEdits || readOutbox().length) return false;
  for (const apply of staged) apply();
  flushStorage();
  // Local storage is now the server's copy, so the diff baseline has to be too
  // — otherwise the next save would queue every row as changed.
  for (const entity of ENTITIES) {
    if (joining || entity.key !== TEAM) snapshots.set(entity.key, fingerprint(entity, entity.load()));
  }
  localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
  onPulled?.();
  return true;
}

// ─── The round trip ──────────────────────────────────────────────────────────

let running: Promise<void> | null = null;
let repeatRequested = false;
let sweeping = false;

async function syncFiles(session: number) {
  if (sweeping) return;
  sweeping = true;
  try {
    const swept = await sweepFiles(loadProjects()).catch(() => null);
    const filesWaiting = swept ? swept.outstanding : await countOutstanding(loadProjects());
    if (session === generation) emit({ filesWaiting });
  } catch { /* File checks are retried on the next sync. */ }
  finally { sweeping = false; }
}

export function sync(): Promise<void> {
  if (!supabase || state.phase === 'off' || !isAdopted()) return Promise.resolve();
  if (running) {
    repeatRequested = true;
    return running;
  }
  const session = generation;
  running = (async () => {
    emit({ phase: 'syncing', error: null, errorDetail: null });
    // Let the caller store this promise before a synchronous storage error.
    await Promise.resolve();
    try {
      const conflicts: Conflict[] = [];
      let failure: Error | undefined;
      // Put explicit roster saves ahead of unrelated queued work.
      const queue = readOutbox().sort((a, b) => Number(b.entity === TEAM) - Number(a.entity === TEAM));
      for (const pending of queue) {
        if (session !== generation) return;
        try {
          const clash = await pushOne(pending);
          if (session !== generation) return;
          if (clash) {
            conflicts.push(clash);
            if (pending.entity === TEAM) emit({ teamStatus: 'conflict' });
          }
          else dequeue([pending]);
        } catch (error) {
          if (session !== generation) return;
          if (pending.entity === TEAM) emit({ teamStatus: 'failed', teamError: errorSummary(error) });
          const label = entityByKey.get(pending.entity)?.label ?? pending.entity;
          failure ??= new Error(label + ' — ' + errorDetail(error));
        }
      }
      if (session !== generation) return;
      flushStorage();
      try {
        await pullTeam(session);
      } catch (e) {
        failure ??= new Error('Team members — ' + errorDetail(e));
      }
      if (session !== generation) return;
      if (failure) {
        emit({ conflicts });
        throw failure;
      }

      if (conflicts.length > 0) {
        // The pull is held back on purpose: replacing local now would wipe the
        // very edit the person is being asked about.
        emit({ phase: 'conflict', conflicts, pending: readOutbox().length });
        return;
      }

      if (readOutbox().length || !(await pullAll(session))) {
        if (session === generation) {
          emit({ phase: 'idle', pending: readOutbox().length });
          schedulePush();
        }
        return;
      }
      emit({
        phase: 'idle',
        conflicts: [],
        error: null,
        errorDetail: null,
        pending: readOutbox().length,
        lastSyncedAt: localStorage.getItem(LAST_SYNC_KEY),
      });

      /*
       * Files come last and do not fail the sync.
       *
       * They are big and slow next to a project document, and a photo that has
       * not gone up yet is a smaller problem than a schedule that has not — so
       * the schedule is never held up behind a hundred megabytes of pictures,
       * and a bucket that is briefly unreachable does not turn the whole round
       * trip red. What is outstanding is counted and said instead.
       */
      void syncFiles(session);
    } catch (e) {
      if (session !== generation) return;
      const detail = errorDetail(e);
      const offline = /fetch|network|load failed/i.test(detail) || !navigator.onLine;
      emit({
        phase: offline ? 'offline' : 'error',
        error: offline ? null : errorSummary(e),
        errorDetail: offline ? null : detail,
        pending: readOutbox().length,
      });
    } finally {
      running = null;
      if ((repeatRequested || session !== generation) && state.phase !== 'off') {
        repeatRequested = false;
        queueMicrotask(() => { void sync(); });
      }
    }
  })();
  return running;
}

// ─── Resolving a conflict ────────────────────────────────────────────────────

/** Keep this device's copy: re-baseline to the server's version and push over it. */
export async function resolveKeepMine(conflict: Conflict): Promise<void> {
  if (!supabase || !readOutbox().some((entry) => entry.entity === conflict.entity &&
    entry.id === conflict.id && entry.revision === conflict.revision)) return;
  const entity = entityByKey.get(conflict.entity);
  if (!entity) return;
  const { data, error } = await supabase.from(entity.table).select('updated_at').eq(primaryKey(entity.key), conflict.id).maybeSingle();
  if (error) {
    emit({ phase: 'error', error: errorSummary(error), errorDetail: errorDetail(error) });
    return;
  }
  if ((conflict.entity === TEAM || protectWorkflow(entity.key, conflict.id)) &&
      (data?.updated_at !== conflict.serverVersion || !readOutbox().some(entry =>
        entry.entity === conflict.entity && entry.id === conflict.id && entry.revision === conflict.revision))) {
    // The user has not reviewed this newer version.
    await sync();
    return;
  }
  setBaseline(conflict.entity, conflict.id, (data as any)?.updated_at);
  emit({ conflicts: state.conflicts.filter((c) => c !== conflict), phase: 'idle' });
  await sync();
}

/** Take the server's copy: drop the local change and let the pull bring it down. */
export async function resolveTakeTheirs(conflict: Conflict): Promise<void> {
  dequeue([{ entity: conflict.entity, id: conflict.id, op: conflict.op ?? 'upsert', at: '', revision: conflict.revision }]);
  emit({
    conflicts: state.conflicts.filter((c) => c !== conflict),
    phase: 'idle',
    pending: readOutbox().length,
  });
  await sync();
}

// ─── First run ───────────────────────────────────────────────────────────────

/** Whether the server has anything in it yet. Decides which way the first sync runs. */
export async function serverIsEmpty(): Promise<boolean> {
  if (!supabase) return false;
  for (const entity of ENTITIES) {
    const { count, error } = await supabase.from(entity.table).select('*', { count: 'exact', head: true });
    if (error || typeof count !== 'number') throw error ?? new Error('Server count unavailable');
    if (count > 0) return false;
  }
  return true;
}

/**
 * Seed the server from this device.
 *
 * The one direction that is never automatic. Every device holds its own world
 * right now, and picking which one becomes everybody's is a decision with a
 * loser — so it is made once, by a person, on the machine they name.
 */
export async function uploadEverything(): Promise<void> {
  if (!supabase) return;
  emit({ phase: 'syncing', error: null });
  try {
    const edits = unlinkedEdits;
    const session = generation;
    clearBaseline();
    for (const entity of ENTITIES) {
      const items = entity.load();
      if (items.length === 0) continue;
      const rows = items.map((item, i) => entity.toRow(item, i));
      const { data, error } = await supabase.from(entity.table).upsert(rows).select('*');
      if (error) throw error;
      setBaselines(((data ?? []) as any[]).map((r) => ({
        entity: entity.key, id: String(r[primaryKey(entity.key)]), version: r.updated_at,
      })));
    }
    if (session !== generation) return;
    if (edits !== unlinkedEdits || readOutbox().length) {
      throw new Error('Changes made during setup are still on this device. Review them before retrying.');
    }
    flushStorage();
    seedSnapshots();
    markAdopted();
    localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
    emit({ phase: 'idle', pending: 0, lastSyncedAt: localStorage.getItem(LAST_SYNC_KEY) });
    beginLive();
  } catch (e) {
    emit({ phase: 'error', error: errorSummary(e), errorDetail: errorDetail(e) });
  }
}

/**
 * Take the server's copy, replacing what is on this device.
 *
 * The project rows include inventory entries and file metadata. File contents
 * are cached separately on the device.
 */
export async function adoptServer(): Promise<void> {
  if (!supabase) return;
  emit({ phase: 'syncing', error: null });
  try {
    if (!(await pullAll(generation, true))) throw new Error('Joining stopped to protect pending edits.');
    markAdopted();
    emit({
      phase: 'idle',
      pending: 0,
      conflicts: [],
      lastSyncedAt: localStorage.getItem(LAST_SYNC_KEY),
    });
    beginLive();
  } catch (e) {
    emit({ phase: 'error', error: errorSummary(e), errorDetail: errorDetail(e) });
  }
}

// ─── Starting and stopping ───────────────────────────────────────────────────

let channel: { unsubscribe: () => void } | null = null;
let poll: ReturnType<typeof setInterval> | null = null;

/**
 * Begin syncing. Safe to call more than once.
 *
 * Live updates come over a websocket, with a slow poll behind them: a socket
 * that drops on a lift or a tunnel does not always say so, and a minute's
 * staleness is a better failure than an afternoon's.
 */
export async function start(): Promise<void> {
  if (!supabase) return;
  seedSnapshots();

  // Detect edits made while a first upload or download is in flight.
  if (!isAdopted()) {
    observeSaves(() => { unlinkedEdits++; });
    emit({ phase: 'unlinked', pending: 0, conflicts: [], error: null, errorDetail: null });
    return;
  }

  emit({
    phase: 'idle',
    pending: readOutbox().length,
    lastSyncedAt: localStorage.getItem(LAST_SYNC_KEY),
  });
  beginLive();
  await sync();
}

/** Start listening and polling. Only ever called on an adopted device. */
function beginLive(): void {
  if (!supabase || channel) return;
  observeSaves(recordSave);

  const ch = supabase.channel('planner-sync');
  for (const entity of ENTITIES) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table: entity.table }, () => {
      schedulePull();
    });
  }
  ch.subscribe();
  channel = ch;

  poll = setInterval(() => { void sync(); }, 60_000);
  window.addEventListener('online', onBackOnline);
  window.addEventListener('focus', onVisible);
  window.addEventListener('pageshow', onVisible);
  document.addEventListener('visibilitychange', onVisible);
}

export function stop(): void {
  generation++;
  if (pushTimer) clearTimeout(pushTimer);
  if (pullTimer) clearTimeout(pullTimer);
  window.removeEventListener('focus', onVisible);
  window.removeEventListener('pageshow', onVisible);
  document.removeEventListener('visibilitychange', onVisible);
  observeSaves(null);
  channel?.unsubscribe();
  channel = null;
  if (poll) clearInterval(poll);
  poll = null;
  window.removeEventListener('online', onBackOnline);
  emit({ phase: 'off', conflicts: [], teamStatus: 'unknown', teamCheckedAt: null, teamError: null });
}

function onVisible() {
  if (document.visibilityState === 'visible') schedulePull();
}

const onBackOnline = () => { void sync(); };

/*
 * A change of our own comes back down the socket as an event, so a pull is
 * debounced rather than immediate — otherwise every push would trigger one.
 */
let pullTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePull() {
  if (pullTimer) clearTimeout(pullTimer);
  pullTimer = setTimeout(() => { void sync(); }, 800);
}
