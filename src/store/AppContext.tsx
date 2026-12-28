import React, {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useReducer,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { can, DEFAULT_PASSCODES, fallbackTab } from '../lib/access';
import { canOpenPage } from '../lib/pageAccess';
import { useAuth, clampToCeiling } from './AuthContext';
import { isRemoteEnabled } from '../lib/supabase';
import { onRemoteChange, start as startSync, stop as stopSync } from '../lib/sync/engine';
import type { AppState, CrmContact, Project, TabName, TeamMember, ProjectInputs, PhaseTemplate, ListCategory, AuctionAppSettings, ProjectStatus, ChecklistTemplateSection, ChecklistTemplateItem, ProjectChecklist, ManualShift, ProjectDocuments, SupplyItem, ShiftTimeSettings, ShiftNote, ServiceCategory, LoggedHours } from '../types';
import {
  loadProjects, saveProjects,
  loadTeamMembers, saveTeamMembers,
  loadLists, saveLists,
  loadPhaseTemplates, savePhaseTemplates,
  loadAuctionSettings, saveAuctionSettings,
  loadChecklistTemplate, saveChecklistTemplate,
  loadSupplies, saveSupplies,
  loadSupplyCategories,
  loadShiftTimes, saveShiftTimes, DEFAULT_SHIFT_TIMES, saveSupplyCategories,
  loadServices, saveServices,
  loadAccess, saveAccess, type AccessState,
  loadCrmContacts, saveCrmContacts,
} from '../lib/storage';
import { prepareSchedules, samePlanningState } from '../lib/scheduleTransactions';
import { ScheduleReview } from '../components/ScheduleReview';
import { normalizeChecklist, EMPTY_ITEM_STATE } from '../lib/checklist';
import { normalizeDocuments, allFileIds } from '../lib/documents';
import { deleteFile } from '../lib/fileStore';

// ─── Actions ──────────────────────────────────────────────────────────────────

type Action =
  | { type: 'SET_ACTIVE_TAB'; tab: TabName; crmCommunityId?: string }
  | { type: 'SET_PROJECT_LIST_FILTER'; filter: ProjectStatus | 'all' }
  | { type: 'SET_ACTIVE_PROJECT'; id: string | null }
  | { type: 'CREATE_PROJECT'; project: Project }
  | { type: 'DELETE_PROJECT'; id: string }
  | { type: 'SAVE_PLANS'; changes: Project[] }
  | { type: 'UPDATE_TEAM_MEMBERS'; members: TeamMember[] }
  | { type: 'UPDATE_LISTS'; lists: ListCategory[] }
  | { type: 'UPDATE_PHASE_TEMPLATES'; phaseTemplates: PhaseTemplate[] }
  | { type: 'UPDATE_AUCTION_SETTINGS'; settings: AuctionAppSettings }
  | { type: 'UPDATE_CHECKLIST_TEMPLATE'; checklistTemplate: ChecklistTemplateSection[] }
  | { type: 'UPDATE_CHECKLIST'; id: string; checklist: ProjectChecklist }
  | { type: 'LOAD_STATE'; state: Partial<AppState> }
  | { type: 'SET_LOCK'; projectId: string; which: 'inputs' | 'schedule'; locked: boolean }
  | { type: 'UPDATE_DOCUMENTS'; projectId: string; documents: ProjectDocuments }
  | { type: 'UPDATE_SUPPLIES'; supplies: SupplyItem[] }
  | { type: 'UPDATE_SUPPLY_CATEGORIES'; categories: string[]; supplies?: SupplyItem[] }
  | { type: 'UPDATE_SHIFT_TIMES'; times: ShiftTimeSettings }
  | { type: 'UPDATE_SERVICES'; services: ServiceCategory[] }
  | { type: 'SET_SCHEDULE_DRAFT'; project: Project }
  | { type: 'DISCARD_DRAFT'; id: string }
  /** Swap a project wholesale — what an import produces is a whole project. */
  | { type: 'REPLACE_PROJECT'; project: Project }
  | { type: 'SET_ACCESS'; access: AccessState }
  | { type: 'UPDATE_CRM_CONTACTS'; contacts: CrmContact[] }
  | { type: 'SET_SHIFT_NOTES'; projectId: string; notes: ShiftNote[] }
  | { type: 'SET_LOGGED_HOURS'; projectId: string; logged: LoggedHours[] };

/** A shift built by hand on the Schedule tab rather than by the generator. */
export type NewShift = ManualShift;


// ─── Reducer ──────────────────────────────────────────────────────────────────

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_ACTIVE_TAB':
      return { ...state, activeTab: action.tab, crmCommunityId: action.crmCommunityId };

    case 'SET_PROJECT_LIST_FILTER':
      return { ...state, projectListFilter: action.filter === 'all' ? 'active' : action.filter };

    case 'SET_ACTIVE_PROJECT':
      return { ...state, activeProjectId: action.id };

    case 'CREATE_PROJECT': {
      const projects = [...state.projects, action.project];
      saveProjects(projects);
      return { ...state, projects, activeProjectId: action.project.id, activeTab: 'inputs' };
    }

    case 'DELETE_PROJECT': {
      // Drop the project's attachment blobs too — the metadata goes with the
      // project, but the bytes live in IndexedDB and would otherwise be orphaned.
      const doomed = state.projects.find((p) => p.id === action.id);
      if (doomed?.documents) {
        for (const id of allFileIds(normalizeDocuments(doomed.documents))) deleteFile(id);
      }
      const projects = state.projects.filter((p) => p.id !== action.id);
      saveProjects(projects);
      const newActive =
        state.activeProjectId === action.id
          ? (projects[0]?.id ?? null)
          : state.activeProjectId;
      const scheduleDrafts = { ...state.scheduleDrafts };
      delete scheduleDrafts[action.id];
      return { ...state, projects, activeProjectId: newActive, scheduleDrafts };
    }

    case 'SAVE_PLANS': {
      const changed = new Map(action.changes.map(p => [p.id, p]));
      const projects = state.projects.map(p => changed.get(p.id) ?? p);
      const scheduleDrafts = { ...state.scheduleDrafts };
      for (const id of changed.keys()) delete scheduleDrafts[id];
      saveProjects(projects);
      return { ...state, projects, scheduleDrafts };
    }

    case 'UPDATE_TEAM_MEMBERS': {
      return { ...state, teamMembers: action.members };
    }

    case 'UPDATE_LISTS': {
      saveLists(action.lists);
      return { ...state, lists: action.lists };
    }

    case 'UPDATE_PHASE_TEMPLATES': {
      savePhaseTemplates(action.phaseTemplates);
      return { ...state, phaseTemplates: action.phaseTemplates };
    }

    case 'UPDATE_AUCTION_SETTINGS': {
      saveAuctionSettings(action.settings);
      return { ...state, auctionSettings: action.settings };
    }

    case 'UPDATE_CHECKLIST_TEMPLATE': {
      saveChecklistTemplate(action.checklistTemplate);
      return { ...state, checklistTemplate: action.checklistTemplate };
    }

    case 'UPDATE_CHECKLIST': {
      const projects = state.projects.map((p) =>
        p.id === action.id ? { ...p, checklist: action.checklist } : p
      );
      saveProjects(projects);
      return { ...state, projects };
    }

    case 'LOAD_STATE':
      return { ...state, ...action.state };

    /**
     * Two tiers, kept consistent here rather than at the call sites.
     *
     * A locked schedule implies locked inputs: the plan hangs off them, so it
     * cannot be settled while they are still open. Everything else follows from
     * that one invariant — locking the schedule pulls the inputs shut with it,
     * and unlocking the inputs releases the schedule, because leaving it locked
     * would leave a plan frozen against numbers that can now move.
     */
    case 'SET_LOCK': {
      const projects = state.projects.map((p) => {
        if (p.id !== action.projectId) return p;
        const isLocked = action.which === 'inputs' ? action.locked : action.locked || !!p.inputs.isLocked;
        const scheduleLocked =
          action.which === 'schedule' ? action.locked : action.locked ? !!p.inputs.scheduleLocked : false;
        return { ...p, inputs: { ...p.inputs, isLocked, scheduleLocked }, updatedAt: new Date().toISOString() };
      });
      saveProjects(projects);
      return { ...state, projects };
    }

    case 'UPDATE_DOCUMENTS': {
      const projects = state.projects.map((p) =>
        p.id === action.projectId
          ? { ...p, documents: action.documents, updatedAt: new Date().toISOString() }
          : p
      );
      saveProjects(projects);
      return { ...state, projects };
    }

    case 'UPDATE_SUPPLIES': {
      saveSupplies(action.supplies);
      return { ...state, supplies: action.supplies };
    }

    /** Renaming or removing a section has to move its items in the same write. */
    case 'UPDATE_SUPPLY_CATEGORIES': {
      saveSupplyCategories(action.categories);
      if (action.supplies) saveSupplies(action.supplies);
      return {
        ...state,
        supplyCategories: action.categories,
        supplies: action.supplies ?? state.supplies,
      };
    }

    /** Notes ride on inputs but must not invalidate the generated plan. */
    case 'SET_SHIFT_NOTES': {
      const projects = state.projects.map((p) =>
        p.id === action.projectId
          ? { ...p, inputs: { ...p.inputs, shiftNotes: action.notes }, updatedAt: new Date().toISOString() }
          : p
      );
      saveProjects(projects);
      return { ...state, projects };
    }

    /* Logged hours are a record of what happened, so they never touch the plan. */
    case 'SET_LOGGED_HOURS': {
      const projects = state.projects.map((p) =>
        p.id === action.projectId
          ? { ...p, inputs: { ...p.inputs, loggedHours: action.logged }, updatedAt: new Date().toISOString() }
          : p
      );
      saveProjects(projects);
      return { ...state, projects };
    }

    case 'SET_SCHEDULE_DRAFT': {
      const { id } = action.project;
      const stored = state.projects.find(p => p.id === id);
      if (!stored || stored.inputs.scheduleLocked) return state;
      const base = state.scheduleDrafts[id]?.base ?? stored;
      return { ...state, scheduleDrafts: { ...state.scheduleDrafts, [id]: { base, edited: action.project } } };
    }
    case 'DISCARD_DRAFT': {
      const scheduleDrafts = { ...state.scheduleDrafts };
      delete scheduleDrafts[action.id];
      return { ...state, scheduleDrafts };
    }

    case 'UPDATE_CRM_CONTACTS': {
      saveCrmContacts(action.contacts);
      return { ...state, crmContacts: action.contacts };
    }

    case 'SET_ACCESS': {
      saveAccess(action.access);
      // Dropping to a narrower level while standing on a tab it can't open
      // would leave a blank screen, so the move takes the view with it.
      const activeTab = canOpenPage(action.access.level, state.activeTab)
        ? state.activeTab
        : fallbackTab(action.access.level);
      return { ...state, access: action.access, activeTab };
    }

    case 'REPLACE_PROJECT': {
      const projects = state.projects.map((p) => (p.id === action.project.id ? action.project : p));
      saveProjects(projects);
      return { ...state, projects };
    }

    case 'UPDATE_SERVICES': {
      saveServices(action.services);
      return { ...state, services: action.services };
    }

    case 'UPDATE_SHIFT_TIMES': {
      saveShiftTimes(action.times);
      return { ...state, shiftTimes: action.times };
    }

    default:
      return state;
  }
}

// ─── Initial State ────────────────────────────────────────────────────────────

const initialState: AppState = {
  projects: [],
  activeProjectId: null,
  activeTab: 'home',
  teamMembers: [],
  lists: [],
  phaseTemplates: [],
  auctionSettings: { hourlyRate: 95, performanceLevel: 'Average' },
  projectListFilter: 'active',
  checklistTemplate: [],
  supplies: [],
  supplyCategories: [],
  shiftTimes: DEFAULT_SHIFT_TIMES,
  services: [],
  crmContacts: [],
  scheduleDrafts: {},
  access: { level: 'team', passcodes: DEFAULT_PASSCODES },
};

// ─── Context ──────────────────────────────────────────────────────────────────

type SaveDraft = () => void | boolean;

interface AppContextValue {
  registerDraft: (save: SaveDraft | null, discard?: () => void) => void;
  confirmLeave: (leave: () => void) => void;
  state: AppState;
  dispatch: React.Dispatch<Action>;
  activeProject: Project | null;
  generateAndSaveSchedule: (projectId: string, inputsOverride?: ProjectInputs, batch?: boolean) => Promise<boolean>;
  toggleChecklistItem: (projectId: string, itemId: string) => void;
  setChecklistDueDate: (projectId: string, itemId: string, date: string | null) => void;
  setChecklistNote: (projectId: string, itemId: string, note: string) => void;
  addChecklistItem: (projectId: string, item: ChecklistTemplateItem & { sectionId: string }) => void;
  removeChecklistItem: (projectId: string, itemId: string, isCustom: boolean) => void;
  restoreChecklistItems: (projectId: string) => void;
  resetChecklistProgress: (projectId: string) => void;
  updateDocuments: (projectId: string, fn: (docs: ProjectDocuments) => ProjectDocuments) => void;
  setShiftNote: (projectId: string, phaseId: string, date: string, note: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const { ceiling, session } = useAuth();
  const draft = useRef<SaveDraft | null>(null);
  const discardDraft = useRef<(() => void) | undefined>();
  const registerDraft = useCallback((save: SaveDraft | null, discard?: () => void) => {
    draft.current = save;
    discardDraft.current = discard;
  }, []);
  // A menu click can select a project and change tabs together. Hold both
  // actions so choosing Keep editing leaves the whole selection untouched.
  const [pending, setPending] = useState<Array<() => void>>([]);
  const confirmLeave = useCallback((leave: () => void) => {
    if (draft.current) setPending((prior) => [...prior, leave]);
    else leave();
  }, []);
  const guardedDispatch = useCallback((action: Action) => {
    if (action.type === 'UPDATE_TEAM_MEMBERS') {
      if (clampToCeiling(state.access.level, ceiling) !== 'admin') return;
      // Persist and enqueue before leaving Team. Reducers may be replayed or
      // deferred by React and should never notify sync subscribers mid-render.
      saveTeamMembers(action.members);
    }
    if (draft.current && (
      (action.type === 'SET_ACTIVE_TAB' && action.tab !== state.activeTab) ||
      (action.type === 'SET_ACCESS' && !canOpenPage(action.access.level, state.activeTab)) ||
      action.type === 'CREATE_PROJECT' || action.type === 'SET_ACTIVE_PROJECT' ||
      action.type === 'SET_PROJECT_LIST_FILTER'
    )) {
      confirmLeave(() => dispatch(action));
    } else dispatch(action);
  }, [confirmLeave, state.activeTab, ceiling, state.access.level]);

  function resolveLeave(choice: 'save' | 'discard' | 'stay') {
    setPending([]);
    if (choice === 'stay' || (choice === 'save' && draft.current?.() === false)) return;
    if (choice === 'discard') discardDraft.current?.();
    pending.forEach((leave) => leave());
  }

  /** Everything local storage holds, as app state. */
  function readStored() {
    return {
      projects: loadProjects(),
      teamMembers: loadTeamMembers(),
      lists: loadLists(),
      phaseTemplates: loadPhaseTemplates(),
      auctionSettings: loadAuctionSettings(),
      checklistTemplate: loadChecklistTemplate(),
      supplies: loadSupplies(),
      supplyCategories: loadSupplyCategories(),
      shiftTimes: loadShiftTimes(),
      services: loadServices(),
      crmContacts: loadCrmContacts(),
      access: loadAccess(),
    };
  }

  useEffect(() => {
    dispatch({
      type: 'LOAD_STATE',
      state: {
        ...readStored(),
        // Nothing is opened for you. Auto-selecting the first stored project
        // made whichever one happened to be first look like a default.
        activeProjectId: null,
      },
    });
  }, []);

  /*
   * Sync runs only where there is a server and somebody signed in to it.
   *
   * A pull rewrites local storage underneath us, so the engine says when it
   * has, and state is re-read from there. Deliberately without touching the
   * open project or the schedule draft: work in progress is not something a
   * colleague's save two hundred miles away gets to close.
   */
  useEffect(() => {
    if (!isRemoteEnabled || !session) return;
    onRemoteChange((scope) => dispatch({ type: 'LOAD_STATE',
      state: scope === 'team' ? { teamMembers: loadTeamMembers() } : readStored(),
    }));
    void startSync();
    return () => {
      onRemoteChange(null);
      stopSync();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const activeProject =
    state.projects.find((p) => p.id === state.activeProjectId) ?? null;

  const [review, setReview] = useState<{
    source: AppState;
    prepared: ReturnType<typeof prepareSchedules>;
    resolve: (applied: boolean) => void;
  } | null>(null);

  async function generateAndSaveSchedule(projectId: string, inputsOverride?: ProjectInputs, batch = false): Promise<boolean> {
    if (!can(access.level, 'editSchedule') || review) return false;
    try {
      const prepared = prepareSchedules(state, projectId, inputsOverride, batch);
      if (prepared.preview.length > 0) {
        return await new Promise<boolean>((resolve) => setReview({ source: state, prepared, resolve }));
      }
      dispatch({ type: 'SAVE_PLANS', changes: prepared.changes });
      return true;
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Unable to generate this schedule. No plans were changed.');
      return false;
    }
  }

  function finishReview(apply: boolean) {
    if (!review) return;
    setReview(null);
    if (apply && (!can(access.level, 'editSchedule') || !samePlanningState(review.source, state))) {
      window.alert('Planner data changed during review. Rebuild the preview before saving.');
      apply = false;
    }
    if (apply) dispatch({ type: 'SAVE_PLANS', changes: review.prepared.changes });
    review.resolve(apply);
  }

  // ── Checklist mutations ─────────────────────────────────────────────────────
  // Each one reads the project's current checklist, applies a narrow change, and
  // writes the whole checklist back through UPDATE_CHECKLIST.

  function mutateChecklist(projectId: string, fn: (c: ProjectChecklist) => ProjectChecklist) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return;
    dispatch({ type: 'UPDATE_CHECKLIST', id: projectId, checklist: fn(normalizeChecklist(project.checklist)) });
  }

  function updateItemState(
    checklist: ProjectChecklist,
    itemId: string,
    patch: Partial<ProjectChecklist['itemStates'][string]>
  ): ProjectChecklist {
    const current = checklist.itemStates[itemId] ?? EMPTY_ITEM_STATE;
    return { ...checklist, itemStates: { ...checklist.itemStates, [itemId]: { ...current, ...patch } } };
  }

  function toggleChecklistItem(projectId: string, itemId: string) {
    mutateChecklist(projectId, (c) => {
      const done = !(c.itemStates[itemId]?.done ?? false);
      return updateItemState(c, itemId, { done, completedAt: done ? new Date().toISOString() : null });
    });
  }

  function setChecklistDueDate(projectId: string, itemId: string, date: string | null) {
    mutateChecklist(projectId, (c) => updateItemState(c, itemId, { dueDateOverride: date }));
  }

  function setChecklistNote(projectId: string, itemId: string, note: string) {
    mutateChecklist(projectId, (c) => updateItemState(c, itemId, { note }));
  }

  function addChecklistItem(projectId: string, item: ChecklistTemplateItem & { sectionId: string }) {
    mutateChecklist(projectId, (c) => ({ ...c, customItems: [...c.customItems, item] }));
  }

  /**
   * Custom items are deleted outright; template items are only hidden for this
   * project, so the shared template stays intact.
   */
  function removeChecklistItem(projectId: string, itemId: string, isCustom: boolean) {
    mutateChecklist(projectId, (c) =>
      isCustom
        ? { ...c, customItems: c.customItems.filter((i) => i.id !== itemId) }
        : { ...c, excludedItemIds: [...new Set([...c.excludedItemIds, itemId])] }
    );
  }

  function restoreChecklistItems(projectId: string) {
    mutateChecklist(projectId, (c) => ({ ...c, excludedItemIds: [] }));
  }

  function resetChecklistProgress(projectId: string) {
    mutateChecklist(projectId, (c) => ({ ...c, itemStates: {} }));
  }

  // ── Documents ───────────────────────────────────────────────────────────────
  // Inventory rows and file metadata. Blobs go to IndexedDB via lib/fileStore;
  // only what's small enough for localStorage is written back through here.

  /**
   * Note against one shift. Stored on inputs beside the other hand edits, so
   * regenerating the plan doesn't wipe what someone wrote; an empty note drops
   * the row rather than leaving a blank one behind.
   */
  function setShiftNote(projectId: string, phaseId: string, date: string, note: string) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return;
    const existing = project.inputs.shiftNotes ?? [];
    const rest = existing.filter((n) => !(n.phaseId === phaseId && n.date === date));
    const trimmed = note.trim();
    dispatch({
      type: 'SET_SHIFT_NOTES',
      projectId,
      notes: trimmed ? [...rest, { phaseId, date, note: trimmed }] : rest,
    });
  }

  function updateDocuments(projectId: string, fn: (docs: ProjectDocuments) => ProjectDocuments) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return;
    dispatch({ type: 'UPDATE_DOCUMENTS', projectId, documents: fn(normalizeDocuments(project.documents)) });
  }

  /*
   * The level every reader sees, never above what the account allows.
   *
   * Clamped here rather than corrected by an effect, because an effect leaves
   * one render where the device is still showing the higher level — which on a
   * crew phone is a flash of the admin app. The stored value is left alone: a
   * device that dropped to Team Member keeps that choice, and an account
   * downgraded on the server simply stops being able to reach past it.
   */
  const access = useMemo(
    () => ({ ...state.access, level: clampToCeiling(state.access.level, ceiling) }),
    [state.access, ceiling]
  );
  const guarded = useMemo(() => ({ ...state, access }), [state, access]);

  return (
    <AppContext.Provider
      value={{
        state: guarded, dispatch: guardedDispatch, confirmLeave, registerDraft, activeProject, generateAndSaveSchedule,
        toggleChecklistItem, setChecklistDueDate, setChecklistNote,
        addChecklistItem, removeChecklistItem, restoreChecklistItems, resetChecklistProgress,
        updateDocuments, setShiftNote,
      }}
    >
      {children}
      {pending.length > 0 && <LeaveDialog page={state.activeTab} onChoose={resolveLeave} />}
      {review && <ScheduleReview preview={review.prepared.preview} onFinish={finishReview} />}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}

export function useUnsavedChanges(dirty: boolean, save: SaveDraft, onDiscard?: () => void) {
  const { registerDraft } = useApp();
  useLayoutEffect(() => {
    if (!dirty) return;
    registerDraft(save, onDiscard);
    return () => registerDraft(null);
  }, [dirty, registerDraft, save, onDiscard]);
  useBeforeUnload(dirty);
}

export function useBeforeUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

function LeaveDialog({ page, onChoose }: {
  page: TabName;
  onChoose: (choice: 'save' | 'discard' | 'stay') => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="leave-title" onCancel={(e) => { e.preventDefault(); onChoose('stay'); }}
      className="rounded-2xl p-5 w-[94vw] max-w-md shadow-xl text-teal-900 backdrop:bg-black/40">
      <h2 id="leave-title" className="font-semibold text-xl">Save changes to {page === 'team' ? 'Team' : 'Settings'}?</h2>
      <p className="mt-2 text-sm text-ios-gray-600">Leaving without saving will discard your edits.</p>
      <div className="mt-5 flex flex-wrap gap-2 text-sm font-semibold">
        <button className="rounded-xl min-h-[44px] px-3 bg-ios-gray-100" onClick={() => onChoose('stay')}>Keep editing</button>
        <button className="rounded-xl min-h-[44px] px-3 text-red-700" onClick={() => onChoose('discard')}>Discard</button>
        <button className="flex-1 min-w-[80px] rounded-xl min-h-[44px] px-4 bg-teal-700 text-white" onClick={() => onChoose('save')}>Save</button>
      </div>
    </dialog>
  );
}
