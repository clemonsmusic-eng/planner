// ─── Availability ────────────────────────────────────────────────────────────
export type AvailabilitySlot = 'Full Day' | 'AM' | 'PM' | 'Unavailable';

export interface TeamMemberAvailability {
  Mon: AvailabilitySlot;
  Tue: AvailabilitySlot;
  Wed: AvailabilitySlot;
  Thu: AvailabilitySlot;
  Fri: AvailabilitySlot;
  Sat: AvailabilitySlot;
  Sun: AvailabilitySlot;
}

// Stored alongside the regular weekdays in the existing Team availability JSON.
export interface AvailabilityOverride {
  id: string;
  startDate: string;
  endDate: string;
  days?: (keyof TeamMemberAvailability)[];
  slot: AvailabilitySlot | 'Custom';
  startTime?: string;
  endTime?: string;
  note?: string;
}

export type RoleType =
  | 'PM'
  | 'Lead'
  | 'PM/Lead'
  | 'Specialist'
  | 'Assist PM'
  | 'Mover';

export type PhaseId =
  | 'phase-1'
  | 'phase-2'
  | 'phase-3'
  | 'phase-4-1'
  | 'phase-4-2'
  | 'phase-5-1'
  | 'phase-5-2'
  | 'phase-6'
  | 'phase-lot-prep'
  | 'phase-pickup-prep'
  | 'phase-7';

export type MemberPhaseRole = RoleType[] | 'N/A';
export type MemberPhaseRoles = Record<PhaseId, MemberPhaseRole>;

export interface TeamMember {
  profileId?: string | null;
  id: string;
  name: string;
  phaseRoles: MemberPhaseRoles;
  availability: TeamMemberAvailability & { overrides?: AvailabilityOverride[] };
  minHoursPerWeek: number;
  maxHoursPerWeek: number;
  isPriority: boolean;
  experience?: TeamMemberExperience;
  timeOff?: TimeOffRequest[];
}

// ─── Phase Templates ──────────────────────────────────────────────────────────
export type PhaseShift = 'AM' | 'PM' | 'Full Day' | 'client-pref' | '8am-move-day';

export interface PhaseRole {
  role: RoleType;
  isLocked?: boolean; // PM / Assist PM locked across project
}

export interface PhaseTemplate {
  id: string;
  order: number | string;
  name: string;
  minHours: number;
  maxHours: number;
  minTeamSize: number;
  maxTeamSize: number;
  roles: PhaseRole[];
  shift: PhaseShift;
  isAM?: boolean; // true = AM block
  isPM?: boolean; // true = PM block
}

/**
 * The services a client can contract, grouped the way the quote groups them.
 * Editable in Settings, so it lives on app state rather than staying a
 * hard-coded catalogue.
 */
export interface ServiceCategory {
  category: string;
  services: string[];
}

// ─── List Category ────────────────────────────────────────────────────────────
export interface ListCategory {
  id: string;
  name: string;
  items: string[];
}

// ─── Project Inputs ───────────────────────────────────────────────────────────
export type MoveType =
  | ''
  | 'Inhouse'
  | 'Outbound'
  | 'Full Move'
  | 'Long Distance Move'
  | 'Inbound'
  | 'Emergency Move'
  | 'Downsize Only'
  | 'Cleanout'
  | 'Pack Only';

export interface PhaseDateMove {
  id: string;
  phaseId: string;
  originalDate: string;
  newDate: string;
}

/**
 * A shift added by hand on the Schedule tab. Stored on the inputs, not just on
 * the generated schedule, so regenerating the plan keeps it.
 */
export interface ManualShift {
  shiftId?: string;
  entryIds?: string[];
  date: string;
  phaseId: string;
  phaseName: string;
  shift: 'AM' | 'PM' | 'Full Day';
  hours: number;
  roles: RoleType[];
  /**
   * Who works each role, parallel to `roles`. A null is an open slot, which is
   * what every role used to be — the shift sheet can now crew itself.
   */
  assigned?: (string | null)[];
}

/**
 * A start time set on one shift, overriding the AM/PM default from Settings.
 *
 * Kept on the inputs rather than on the generated schedule, for the same
 * reason as notes and hand-added shifts: the schedule is rebuilt from scratch
 * on every regenerate, and a time someone set deliberately is not something to
 * throw away with it.
 */
export interface ShiftStartTime {
  phaseId: string;
  date: string;
  /** HH:mm, 24-hour. */
  time: string;
}

/**
 * A free-text note against one shift. Kept on inputs rather than on the
 * generated schedule for the same reason as added and removed shifts: the
 * schedule is thrown away and rebuilt on every regenerate, and a note someone
 * typed is not something to throw away with it.
 */
export interface ShiftNote {
  phaseId: string;
  date: string;
  note: string;
}

/** A generator-placed shift the user deleted, likewise remembered across regeneration. */
export interface RemovedShift {
  shiftId?: string;
  date: string;
  phaseId: string;
}
export type FlexibilityLevel = 'None' | 'Low' | 'Medium' | 'High';
export type DensityLevel = 'Light' | 'Moderate' | 'Heavy';
export type TimePreference = 'AM' | 'PM';

export interface CleanoutOptions {
  enabled: boolean;
  type: string;
  startDate: string; // ISO date string
}

export type ExperienceLevel = 'High' | 'Average' | 'Low';

export interface TeamMemberExperience {
  packAndSort: ExperienceLevel;
  cleanout: ExperienceLevel;
}

export interface TimeOffRequest {
  id: string;
  startDate: string; // ISO date YYYY-MM-DD
  endDate: string;   // ISO date YYYY-MM-DD
  note?: string;
}

export interface AuctionOptions {
  enabled: boolean;
  lotCount?: number;
}

export interface AuctionAppSettings {
  hourlyRate: number;
  performanceLevel: ExperienceLevel;
}

/**
 * Budgeted man-hours, split the way the client's quote splits them. Planning
 * and packing are priced separately but spend from one allowance.
 */
export interface PhaseBudgetHours {
  planning: number;
  packing: number;
  move: number;
  dispersals: number;
}

export interface DateOverride {
  id: string;
  date: string; // ISO date string
  shift: AvailabilitySlot;
  reason: string;
}

export type ProjectStatus = 'draft' | 'active' | 'archived';

export interface ProjectInputs {
  // Client Info
  clientName: string;
  projectName: string;
  community: string;
  communityId?: string;
  roomNumber?: string;
  /** A historical entry created without a separate move plan. */
  fromCompletedHistory?: boolean;
  completedMoveDate?: string;
  moveMonthDay?: string;
  /**
   * Team member id of the PM who owns the job. Distinct from the PM the
   * scheduler assigns to a given shift — that can vary day to day, this is who
   * the job belongs to.
   */
  projectManagerId?: string | null;
  /** Where the move starts and ends. Free text: these are postal addresses,
   *  not entries from a list. */
  originAddress?: string;
  destinationAddress?: string;
  /** Shared logistics can change independently of a locked shift plan. */
  contractors?: ProjectContractor[];
  extraStops?: MoveStop[];
  moveType: MoveType;
  status: ProjectStatus;
  // Dates
  targetMoveDate: string; // ISO date string
  earliestStartDate: string; // ISO date string
  hardDeadline: string; // ISO date string
  flexibilityLevel: FlexibilityLevel;
  // Property
  originSqFt: number;
  destinationSqFt: number;
  densityLevel: DensityLevel;
  // Budget & Preferences
  /**
   * Man-hours per group of phases. Replaces the single budgetedManHours the
   * app used to carry — see lib/budgets for what each group covers.
   */
  phaseBudgets: PhaseBudgetHours;
  clientTimePreference: TimePreference;
  specialNotes: string;
  // Services Contracted — sub-service labels from SERVICE_CATALOG
  contractedServices: string[];
  // Optional Services
  cleanout: CleanoutOptions;
  auction: AuctionOptions;
  // Schedule Overrides
  dateOverrides: DateOverride[];
  /**
   * Two tiers. The inputs lock stops the numbers a plan was generated from
   * being changed; the schedule lock stops the plan itself being touched.
   * Locking the schedule implies the inputs are locked too — a settled plan
   * can't sit on inputs someone is still editing — so unlocking the inputs
   * necessarily releases the schedule with them.
   */
  isLocked?: boolean;
  scheduleLocked?: boolean;
  phaseDateMoves?: PhaseDateMove[];
  shiftEdits?: {
    date: string;
    phaseId: string;
    shiftId: string;
    entryIds?: string[];
    hours?: number;
    shift?: ScheduleEntry['shift'];
    roles?: RoleType[];
    assigned?: (string | null)[];
  }[];
  /** Hand edits to the shift list, replayed whenever the plan regenerates. */
  addedShifts?: ManualShift[];
  removedShifts?: RemovedShift[];
  /** Per-shift notes, keyed by phase and date. */
  shiftNotes?: ShiftNote[];
  /** Per-shift start times, where one was set rather than left to Settings. */
  shiftStartTimes?: ShiftStartTime[];
  /** Hours actually worked, entered after the fact. */
  loggedHours?: LoggedHours[];
  /** People outside the team this job goes through. */
  contacts?: ProjectContact[];
}

/**
 * When a shift starts. The app has only ever known AM, PM and Full Day; these
 * turn that into a clock time, and the end comes from the shift's own hours so
 * a 4-hour AM and a 6-hour AM don't claim the same window.
 */
export interface ShiftTimeSettings {
  am: string;  // HH:mm
  pm: string;  // HH:mm
}

// ─── Schedule ─────────────────────────────────────────────────────────────────
export type AssignmentStatus = 'assigned' | 'needs-assignment' | 'over-max' | 'conflict';

export interface ScheduleEntry {
  shiftId?: string;
  id: string;
  date: string; // ISO date string
  phaseName: string;
  phaseId: string;
  role: RoleType;
  assignedMember: string | null; // TeamMember id, or null
  assignedMemberName: string | null;
  shift: 'AM' | 'PM' | 'Full Day';
  hours: number;
  status: AssignmentStatus;
  warnings: string[];
}

export interface ScheduleDay {
  date: string;
  label: string; // e.g. "Mon Apr 28"
  entries: ScheduleEntry[];
}

/**
 * What someone actually worked on a project.
 *
 * The schedule says how many hours a job was planned to take; this says how
 * many it took. Kept per person for the whole project rather than per shift:
 * hours get logged off a timesheet at the end of a job, not shift by shift as
 * it runs, and a figure nobody will realistically enter is worse than none.
 */
export interface LoggedHours {
  memberId: string;
  hours: number;
}

export interface TeamHoursSummary {
  memberId: string;
  memberName: string;
  scheduledHours: number;
  maxHours: number;
  isOverMax: boolean;
}

export interface ScheduleResult {
  days: ScheduleDay[];
  totalScheduledHours: number;
  remainingHours: number;
  percentScheduled: number;
  status: 'ON TRACK' | 'OVER BUDGET' | 'UNDER SCHEDULED' | 'NO BUDGET SET';
  teamHours: TeamHoursSummary[];
  lockedPM: string | null;
  lockedAssistPM: string | null;
  suggestedDates: SuggestedDates;
}

export interface SuggestedDates {
  firstVisit: string;
  secondVisit: string;
  sortDays: string[];
  finalPackDay: string;
  moveDay: string;
  cleanoutDays: string[];
  lotPrepDays: string[];
  auctionLotOrg: string | null;
  auctionStart: string | null;
  auctionPickupPrep: string | null;
  auctionPickup: string | null;
}

/**
 * Someone outside the team a job goes through — a community's sales office, a
 * disposal firm, a specialist mover. Kept in one book rather than retyped into
 * each project, because the same handful of people recur across every job at a
 * community.
 */
export interface CrmActivity {
  /** A completed reminder is not itself proof of a phone call or email. */
  completedFollowUp?: boolean;
  id: string;
  date: string;
  kind: 'Call' | 'Email' | 'Visit' | 'Meeting' | 'Note';
  note: string;
}

export interface CrmRelationship {
  id: string;
  status: string;
  followUpDate: string;
  followUpNote: string;
  activities: CrmActivity[];
  updatedAt: string;
}

export interface AutomationRecord {
  id: string;
  projectId?: string;
  status: 'open' | 'done' | 'snoozed';
  until?: string;
  updatedAt: string;
  label: string;
  due: string;
}
export interface ReminderRule {
  id: string;
  title: string;
  anchor: 'first-visit' | 'final-pack' | 'move-day' | 'last-shift' | 'each-visit' | 'target';
  offset: number;
  workdays: boolean;
  enabled: boolean;
}
export interface AutomationSettings {
  disabled: string[];
  horizon: number;
  leadDays: number;
  stockLimit: number;
  staleDays: number;
  custom: ReminderRule[];
}

export interface CommunityGroup {
  /** Standing building requirements. Reservations for a specific job stay on its checklist. */
  moveRules?: Partial<Record<'elevator' | 'insurance' | 'loadingDock' | 'hours', string>>;
  /** The id of the CRM community, independent of its display name. */
  id: string;
  coordinatorId?: string;
  members: { contactId: string; role: string }[];
  excludedIds: string[];
}

export interface CrmContact extends ContactDetails {
  id: string;
  createdAt: string;
  updatedAt: string;
}

/** The fields that describe a contact, wherever it is kept. */
export interface ContactDetails {
  /** From the CRM Contact Type list in Settings, so it stays editable. */
  contactType: string;
  company: string;
  name: string;
  workPhone: string;
  cellPhone: string;
  email: string;
  /**
   * Where they are. Free text like the project's own address fields: these are
   * postal addresses, not entries from a list, and a community's is what the
   * Inputs tab copies into a job's destination.
   */
  address: string;
  serviceDescription: string;
  notes: string;
}

/**
 * A contact attached to one project.
 *
 * A link, not a copy: a row with a `crmId` reads through to the CRM entry, so
 * correcting a phone number once fixes it on every job that firm is on. The
 * price is that the CRM is the single record — deleting an entry that projects
 * point at is warned about rather than done quietly.
 *
 * `details` is only filled in for a one-off, kept on this project because it
 * was deliberately not filed in the book.
 */
export interface ProjectContact {
  id: string;
  crmId: string | null;
  details?: ContactDetails;
}

export interface ContractorContact extends ProjectContact {
  role: string;
  primary?: boolean;
}

export interface ProjectContractor {
  id: string;
  company: string;
  service: string;
  /** Omit to cover every move day, including after a schedule change. */
  date?: string;
  time?: string;
  notes?: string;
  /** Explicit service confirmation for this booking, including all dates if date is blank. */
  confirmedAt?: string;
  confirmedSchedule?: string;
  contacts: ContractorContact[];
}

export interface MoveStop {
  id: string;
  name: string;
  kind: string;
  address: string;
  unit?: string;
  contactName?: string;
  phone?: string;
  time?: string;
  notes?: string;
  date?: string;
  position: 'before' | 'between' | 'after';
}

// ─── Project ──────────────────────────────────────────────────────────────────
// ─── Checklist ────────────────────────────────────────────────────────────────
/**
 * Every checklist item hangs off a milestone the move plan builder produces.
 * Due dates are never stored on the template — they're resolved from the active
 * project's generated schedule, so regenerating the plan re-dates the checklist.
 */
export type ChecklistAnchor =
  | 'earliest-start'
  | 'first-visit'
  | 'second-visit'
  | 'sort-start'
  | 'sort-end'
  | 'final-pack'
  | 'move-day'
  | 'cleanout-start'
  | 'cleanout-end'
  | 'lot-prep-start'
  | 'lot-prep-end'
  | 'auction-lot-org'
  | 'auction-start'
  | 'auction-pickup-prep'
  | 'auction-pickup'
  | 'hard-deadline';

/** Calendar days count weekends; workdays skip them. */
export type ChecklistOffsetMode = 'calendar' | 'workday';

/** Roles named in the PM Checklist. */
export type ChecklistOwner =
  | 'Dir. Bus. Dev'
  | 'Dir. Ops'
  | 'PM'
  | 'Specialist'
  | 'Movers'
  | 'Client'
  | 'Community';

/** Optional services from ProjectInputs that gate a section or item. */
export type ChecklistRequirement = 'cleanout' | 'auction';

export interface ChecklistTemplateItem {
  id: string;
  text: string;
  /** Subsection within the section — "where/when" the item is done. */
  group?: string;
  anchor: ChecklistAnchor;
  offsetDays: number;
  offsetMode: ChecklistOffsetMode;
  owner: ChecklistOwner;
  /** When set, the item only appears for these move types. */
  moveTypes?: MoveType[];
  /** When set, the item only appears if that optional service is enabled. */
  requires?: ChecklistRequirement;
  note?: string;
}

export interface ChecklistTemplateSection {
  id: string;
  name: string;
  order: number;
  description?: string;
  /** Applied to every item in the section unless the item overrides it. */
  moveTypes?: MoveType[];
  requires?: ChecklistRequirement;
  items: ChecklistTemplateItem[];
}

export interface ChecklistItemState {
  done: boolean;
  completedAt: string | null;
  /** Manual due date, overriding the anchor-derived one. */
  dueDateOverride: string | null;
  note: string;
}

/** Per-project checklist progress. Keyed by template item id so it survives regeneration. */
export interface ProjectChecklist {
  itemStates: Record<string, ChecklistItemState>;
  customItems: Array<ChecklistTemplateItem & { sectionId: string }>;
  excludedItemIds: string[];
}

// ─── Project documents ────────────────────────────────────────────────────────

export const INVENTORY_CATEGORIES = ['furniture', 'pictures', 'lamps', 'rugs'] as const;
export type InventoryCategory = typeof INVENTORY_CATEGORIES[number];
export const DISPOSITIONS = ['Moving', 'Donating', 'Auctioning', 'Disposing', 'Family pickup'] as const;
export const TRACKING_STATES = ['Packed', 'Loaded', 'Placed', 'Released'] as const;

/**
 * One row of the Project Inventory sheet. Columns mirror the printed form:
 * # · Item · W · D · H · 🖤 · Origination Location · Destination Location · Comments.
 * Dimensions stay strings so "36", "36 in" and "36.5" all survive as typed.
 */
export interface InventoryItem {
  id: string;
  disposition?: typeof DISPOSITIONS[number];
  trackingStatus?: typeof TRACKING_STATES[number];
  trackedAt?: string;
  /** Identifies a piece across revisions of an attached floor plan. */
  planKey?: string;
  planOrder?: number;
  /** A matched Initial row may supply notes to only one Final item. */
  initialItemId?: string;
  /** Rows saved before the four sheets were introduced belong to Furniture. */
  category?: InventoryCategory;
  /** Missing means automatic. An empty string keeps a continuation line unnumbered. */
  itemNumber?: string;
  item: string;
  width: string;
  depth: string;
  height: string;
  /** The 🖤 column — the client's wishlist. */
  wishlist: boolean;
  originLocation: string;
  destinationLocation: string;
  comments: string;
}

/** The photo subfolders, in the order they're worked through on a job. */
export const PHOTO_FOLDERS = [
  'Origination Before',
  'Inventory',
  'Destination Before',
  'Origination After',
  'Destination After',
  'Cleanout Before',
  'Lots',
  'Cleanout After',
] as const;

export type PhotoFolder = (typeof PHOTO_FOLDERS)[number];

/**
 * A file attached to a project. Only the metadata lives here — the bytes go to
 * IndexedDB under this id, since photo sets run far past the localStorage quota.
 */
export interface ProjectFile {
  id: string;
  /** Photos attached to an inventory item share its stable physical identity. */
  inventoryItemId?: string;
  name: string;
  type: string;
  size: number;
  addedAt: string;
}

export type InventoryVersion = 'Initial' | 'Final';

export interface FinalInventory {
  items: InventoryItem[];
  /** Plan attachments are immutable. A revision arrives under a new file ID. */
  source?: Pick<ProjectFile, 'id' | 'name'>;
  /** Explicit exclusions survive a refresh and can be restored individually. */
  removed?: InventoryItem[];
  edited?: boolean;
}

/** One draw against the master supply inventory, logged on a project. */
export interface SupplyUsage {
  id: string;
  /** SupplyItem id from the master inventory. */
  supplyId: string;
  quantity: number;
  date: string; // ISO date YYYY-MM-DD
  note: string;
}

export interface ProjectDocuments {
  roomDimensions?: { name: string; width: string; depth: string }[];
  /** Original storage key retained for the Initial inventory. */
  furniture: InventoryItem[];
  /** An empty saved Final is distinct from a Final that hasn't been started. */
  finalInventory?: FinalInventory;
  floorPlans: ProjectFile[];
  photos: Partial<Record<PhotoFolder, ProjectFile[]>>;
  supplyUsage?: SupplyUsage[];
}

// ─── Supplies ─────────────────────────────────────────────────────────────────

/**
 * A line in the master supply inventory, which the Director of Operations owns.
 *
 * `stocked` is what's been put on the shelf; what's actually available is that
 * less everything projects have drawn, so a corrected or deleted usage entry
 * restores the stock on its own.
 */
export interface SupplyItem {
  id: string;
  name: string;
  category: string;
  /** Free text — 'box', 'roll', '200 ct'. */
  unit: string;
  description: string;
  stocked: number;
  costPerUnit: number | null;
  /**
   * Consumables get used up on a job and are the only things a project's
   * supply page lists; equipment (drills, ladders, tape measures) is tracked
   * here but never drawn down.
   */
  consumable: boolean;
}


/**
 * A contact attached to one project.
 *
 * A link, not a copy: a row with a `crmId` reads through to the CRM entry, so
 * correcting a phone number once fixes it on every job that firm is on. The
 * price is that the CRM is the single record — deleting an entry that projects
 * point at is warned about rather than done quietly.
 *
 * `details` is only filled in for a one-off, kept on this project because it
 * was deliberately not filed in the book.
 */
export interface ProjectContact {
  id: string;
  crmId: string | null;
  details?: ContactDetails;
}

// ─── Project ──────────────────────────────────────────────────────────────────
export interface Project {
  id: string;
  createdAt: string;
  updatedAt: string;
  inputs: ProjectInputs;
  schedule: ScheduleResult | null;
  checklist?: ProjectChecklist | null;
  documents?: ProjectDocuments | null;
}

// ─── App State ────────────────────────────────────────────────────────────────
export type TabName =
  | 'home' | 'projects' | 'inputs' | 'plan' | 'schedule' | 'checklist'
  | 'move-day' | 'automations'
  | 'settings' | 'team' | 'calendar' | 'staffing' | 'crm' | 'completed'
  | 'furniture' | 'floorplans' | 'photos'
  | 'supplies' | 'project-supplies';

export interface AppState {
  projects: Project[];
  activeProjectId: string | null;
  activeTab: TabName;
  /** Only set when following a community from Completed Projects. */
  crmCommunityId?: string;
  crmContactId?: string;
  moveDayDate?: string;
  moveDayView?: 'contacts' | 'brief' | 'tasks';
  automationProjectId?: string;
  automationWrapUp?: boolean;
  automationView?: 'due' | 'upcoming' | 'snoozed' | 'done';
  staffingDate?: string;
  communityGroups: CommunityGroup[];
  crmRelationships: CrmRelationship[];
  automationRecords: AutomationRecord[];
  automationSettings: AutomationSettings;
  teamMembers: TeamMember[];
  lists: ListCategory[];
  phaseTemplates: PhaseTemplate[];
  auctionSettings: AuctionAppSettings;
  projectListFilter: ProjectStatus | 'all';
  checklistTemplate: ChecklistTemplateSection[];
  supplies: SupplyItem[];
  /** Section names for the supply inventory, in display order. */
  supplyCategories: string[];
  /** When AM and PM shifts start. */
  shiftTimes: ShiftTimeSettings;
  /** The contractable services offered, grouped by category. */
  services: ServiceCategory[];
  /** The contact book, shared across every project. */
  crmContacts: CrmContact[];
  /**
   * Private edits for this account on this device. Only published schedules
   * belong in projects and in the shared project sync queue.
   */
  scheduleDrafts: Record<string, { base: Project; edited: Project }>;
  /** Which level this device is signed in at, and the passcodes guarding them. */
  access: { level: 'admin' | 'pm' | 'team'; passcodes: { pm: string; admin: string } };
}
