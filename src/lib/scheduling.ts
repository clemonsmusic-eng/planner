import { parseISO, addDays } from 'date-fns';
import { validatePhaseDates, validateScheduleInputs } from './scheduleValidation';
import type {
  ProjectInputs,
  ScheduleResult,
  ScheduleEntry,
  ScheduleDay,
  SuggestedDates,
  RoleType,
  PhaseId,
  TeamMember,
  AvailabilitySlot,
  PhaseTemplate,
  ListCategory,
  AuctionAppSettings,
  PhaseBudgetHours,
} from '../types';
import {
  addWorkdays,
  toISODate,
  formatDateLabel,
} from './dateUtils';
import { availabilityForDate, coversShift } from './availability';
import { defaultStartFor, startTimeLookup } from './shiftStartTimes';
import { asTimed, assignShifts, reviewedDays, scheduleTotals, type ExternalBookings } from './staffing';
import { poolBudget, totalBudgetedHours } from './budgets';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Determine the effective shift for a phase on a given date */
function resolveShift(
  phaseShift: string,
  isAM: boolean | undefined,
  isPM: boolean | undefined,
  clientPref: 'AM' | 'PM',
  dateOverrideShift?: AvailabilitySlot
): 'AM' | 'PM' | 'Full Day' {
  if (dateOverrideShift) {
    if (dateOverrideShift === 'AM') return 'AM';
    if (dateOverrideShift === 'PM') return 'PM';
    if (dateOverrideShift === 'Full Day') return 'Full Day';
  }
  if (phaseShift === 'Full Day') return 'Full Day';
  if (phaseShift === 'AM' || isAM) return 'AM';
  if (phaseShift === 'PM' || isPM) return 'PM';
  if (phaseShift === '8am-move-day') return 'AM';
  if (phaseShift === 'client-pref') return clientPref;
  return clientPref;
}

// ─── Suggested dates from an edited schedule ──────────────────────────────────

/**
 * Re-read the plan milestones off the schedule's own entries.
 *
 * `generateSchedule` produces `suggestedDates` alongside the days, but hand
 * edits on the Schedule tab — moving a shift, adding one, deleting the last
 * role of a phase — change the days without going back through the generator.
 * The checklist dates itself from these milestones, so they have to be
 * rederived after every edit or the checklist keeps showing the plan as it was
 * first generated.
 *
 * Phases that no longer appear resolve to empty rather than keeping their old
 * value: a milestone with no shift behind it isn't a date any more, and the
 * checklist renders that as "no date". The two auction milestones that have no
 * phase of their own (lot organization and auction start) are carried forward,
 * since nothing in the days could tell us about them.
 */
export function deriveSuggestedDates(days: ScheduleDay[], previous: SuggestedDates): SuggestedDates {
  const datesFor = (phaseId: string): string[] =>
    [...new Set(days.filter((d) => d.entries.some((e) => e.phaseId === phaseId)).map((d) => d.date))].sort();

  const first = (phaseId: string): string => datesFor(phaseId)[0] ?? '';

  return {
    firstVisit: first('phase-1'),
    secondVisit: first('phase-2'),
    sortDays: datesFor('phase-3'),
    finalPackDay: first('phase-4-1') || first('phase-4-2'),
    moveDay: first('phase-5-1') || first('phase-5-2'),
    cleanoutDays: datesFor('phase-6'),
    lotPrepDays: datesFor('phase-lot-prep'),
    auctionLotOrg: previous.auctionLotOrg,
    auctionStart: previous.auctionStart,
    auctionPickupPrep: first('phase-pickup-prep') || null,
    auctionPickup: first('phase-7') || null,
  };
}

// ─── Main Scheduling Function ─────────────────────────────────────────────────

export type { ExternalBookings } from './staffing';

const AUCTION_MIN_PER_LOT: Record<string, number> = { High: 13, Average: 18, Low: 25 };
const AUCTION_PICKUP_TEAM_SIZE = 4;
const AUCTION_PICKUP_HOURS = 8;
const AUCTION_PREP_TEAM_SIZE = 3;

/**
 * Hours the dispersal allowance leaves for lot prep, once the auction's fixed
 * pickup commitments are covered.
 *
 * Exported so the Inputs tab can say why a lot count larger than the budget
 * won't all be scheduled, using the same arithmetic the generator uses rather
 * than a second copy of it.
 */
export function lotPrepAllowance(
  phaseBudgets: PhaseBudgetHours,
  phaseTemplates: PhaseTemplate[],
  auctionEnabled: boolean
): number {
  if (!auctionEnabled) return poolBudget(phaseBudgets, 'dispersal');
  const prep = phaseTemplates.find((t) => t.id === 'phase-pickup-prep');
  const fixed =
    AUCTION_PICKUP_HOURS * AUCTION_PICKUP_TEAM_SIZE +
    (prep?.minHours ?? 3) * (prep?.minTeamSize ?? 3);
  return Math.max(0, poolBudget(phaseBudgets, 'dispersal') - fixed);
}

export function generateSchedule(
  inputs: ProjectInputs,
  teamMembers: TeamMember[],
  phaseTemplates: PhaseTemplate[],
  /** Reserved: parameter lists no longer feed scheduling now that crew sizes come from templates. */
  _lists: ListCategory[] = [],
  existingBookings: ExternalBookings = {},
  auctionSettings?: AuctionAppSettings
): ScheduleResult {
  const inputIssue = validateScheduleInputs(inputs);
  if (inputIssue) throw new Error(inputIssue);
  const {
    targetMoveDate,
    earliestStartDate,
    phaseBudgets,
    clientTimePreference,
    cleanout,
    auction,
    dateOverrides,
  } = inputs;

  /*
   * An inbound move is receiving only. There is no origin to visit, sort, pack
   * or clean out, so the whole plan is the move day itself: an AM crew of
   * PM + Assist PM + Specialist, and a PM crew of two Specialists.
   */
  const isInbound = inputs.moveType === 'Inbound';

  // ── 1. Team sizes (needed for sort day calculation) ──────────────────────────
  // Crew size is no longer derived from square footage. Every phase starts at its
  // template team size (2 by default) and is adjusted per shift on the Schedule tab.

  const templateSize = (phaseId: PhaseId | string, fallback: number) =>
    phaseTemplates.find(t => t.id === phaseId)?.minTeamSize ?? fallback;

  const packSortSize = templateSize('phase-3', 2);
  const preMoveSize  = templateSize('phase-4-2', 2);
  const moveDaySize  = templateSize('phase-5-2', 2);

  // ── 2. Compute suggested dates ───────────────────────────────────────────────

  const startDate = parseISO(isInbound ? targetMoveDate : earliestStartDate);
  const firstVisitDate = startDate;
  const secondVisitDate = addWorkdays(firstVisitDate, 3);

  // Phase hours derived from editable templates (use minHours as the scheduling baseline)
  const th = (id: string, fallback: number) =>
    phaseTemplates.find((t) => t.id === id)?.minHours ?? fallback;

  const h1  = th('phase-1',   2.5);
  const h2  = th('phase-2',   4);
  const h3  = th('phase-3',   4);
  const h41 = th('phase-4-1', 6);
  const h42 = th('phase-4-2', 3);
  const h51 = th('phase-5-1', 8);
  const h52 = th('phase-5-2', 4);

  // What the lot count says the auction prep is worth, before any budget.
  const auctionEstHoursRaw: number = (() => {
    if (!auction.enabled || cleanout.type !== 'Full - Auction' || !auction.lotCount || auction.lotCount <= 0) return 0;
    const minPerLot = AUCTION_MIN_PER_LOT[auctionSettings?.performanceLevel ?? 'Average'] ?? 18;
    return Math.round((auction.lotCount * minPerLot) / 60 * 10) / 10;
  })();

  // ── Budget-aware phase inclusion ────────────────────────────────────────────
  // Priority order: Phase 1 (required) → Phase 5-1 (required) → Phase 5-2
  // → Phase 2 → Phase 4-1 → Sort days (budget-scaled) → Phase 4-2 (last resort)

  // Required: Phase 1 + AM Move Day (always included, 2 people each).
  // The auction phases used to be deducted here too, back when one pool paid
  // for everything; they now spend from the dispersal allowance instead.
  /*
   * Each group of phases spends from its own allowance, so a long cleanout can
   * no longer quietly eat the hours that were sold for packing. Planning and
   * packing share one pool: they are priced separately on the quote, but moving
   * an hour between the first visit and a sort day is a scheduling call.
   */
  // A zero packing allocation means the client did not buy packing services.
  // Planning hours alone must never create packing visits.
  let packPool = !isInbound && phaseBudgets.packing > 0
    ? poolBudget(phaseBudgets, 'pack') - h1 * templateSize('phase-1', 2)
    : 0;
  let movePool = poolBudget(phaseBudgets, 'move') - (h51 * 2);
  /*
   * The dispersal allowance is not deducted here and does not gate anything.
   * How much cleanout there is comes from the cleanout type and the lot count,
   * not from an hours figure, so an allowance can only report on that work, not
   * shrink it — the Plan tab shows scheduled against budget per pool. What
   * matters is that these hours no longer come out of the packing pool, which
   * is what used to let a big auction quietly eat the packing that was sold.
   */

  // PM Move Day (5-2) — its own allowance has to cover a full crew, since a
  // phase can't run below its minimum team size however tight the budget is.
  const moveDayPMActual = movePool >= h52 * moveDaySize ? moveDaySize : 0;
  movePool -= moveDayPMActual * h52;

  // Second Visit (Phase 2) — include if the packing allowance covers it
  const secondVisitHours = h2 * templateSize('phase-2', 2);
  const includePhase2 = packPool >= secondVisitHours;
  if (includePhase2) packPool -= secondVisitHours;

  // AM Final Pack (Phase 4-1) — include if the packing allowance covers it
  const finalPackHours = h41 * templateSize('phase-4-1', 2);
  const includePhase41 = packPool >= finalPackHours;
  if (includePhase41) packPool -= finalPackHours;

  // Sort days — fill remaining budget, scale team size to fit
  let sortDayCount = 0;
  let actualSortTeamSize = 0;
  /*
   * Sort days fill what's left of the packing allowance.
   *
   * The crew can't be scaled below the phase's minimum team size — addPhaseOnDate
   * clamps it back up, and you can't send one person on a two-person job — so the
   * day count is what flexes. Rounding the days up and the crew down, as this
   * used to, budgeted for a crew that never turned up: a 100-hour allowance
   * bought 102 hours of work, and a 30-hour one bought 38.
   */
  const sortDayHours = packSortSize * h3;
  if (sortDayHours > 0 && packPool >= sortDayHours) {
    actualSortTeamSize = packSortSize;
    sortDayCount = Math.floor(packPool / sortDayHours);
    packPool -= sortDayCount * sortDayHours;
  }

  // PM Final Pack (Phase 4-2) — lowest priority, and likewise all-or-nothing:
  // budgeting for a half crew just meant overspending by the other half.
  const preMoveActual = packPool >= h42 * preMoveSize ? preMoveSize : 0;
  const includePhase42 = preMoveActual > 0;

  // Choose a feasible move date before scoring staff availability. Keep room
  // for every budgeted visit. A short window must never silently drop work.
  const dateSlots = new Map((dateOverrides ?? []).map((row) => [row.date, row.shift]));
  const bookings = asTimed(existingBookings);
  const { times } = bookings;
  const startOf = startTimeLookup(inputs);
  const availability = (date: Date, moveDay = false) => {
    const day = toISODate(date);
    const required = dateSlots.get(day);
    if (required === 'Unavailable') return -1;
    const phases = moveDay ? (isInbound || moveDayPMActual > 0 ? ['phase-5-1', 'phase-5-2'] : ['phase-5-1']) : ['phase-3'];
    // Score temporary hours against the actual proposed visits. A spare hour
    // outside the shift must not pull a move away from a better staffed date.
    const windows = phases.flatMap(id => {
      const template = phaseTemplates.find(p => p.id === id);
      if (!template) return [];
      const edit = inputs.shiftEdits?.find(e => e.phaseId === id && e.date === day);
      const fixed = startOf(id, day);
      const shift = edit?.shift ?? resolveShift(template.shift, template.isAM, template.isPM, clientTimePreference, required);
      const choices = template.shift === 'client-pref' && !required && !fixed && !edit?.shift ? ['AM', 'PM'] as const : [shift];
      return choices.map(slot => {
        const [h, m] = (fixed || defaultStartFor(slot, times)).split(':').map(Number);
        const start = h * 60 + m;
        return {start, end: start + Math.round((edit?.hours ?? template.minHours) * 60)};
      });
    });
    return teamMembers.filter(member => {
      const effective = availabilityForDate(member, day);
      if (effective.slot === 'Time off' || effective.slot === 'Unavailable') return false;
      if (effective.override) return windows.some(({ start, end }) =>
        coversShift(effective, start, end, times.pm) &&
        (!required || coversShift({slot:required}, start, end, times.pm)));
      return !required || effective.slot === 'Full Day' || required === effective.slot;
    }).length;
  };
  const target = parseISO(targetMoveDate);
  const flexibility = inputs.flexibilityLevel ?? 'Low';
  const flex = isInbound || flexibility === 'None' ? 0 : flexibility === 'Low' ? 1 : flexibility === 'Medium' ? 3 : 7;
  const lastVisitDate = includePhase2 ? secondVisitDate : firstVisitDate;
  const hasFinalPack = includePhase41 || includePhase42;
  const hasManualDates = !!(inputs.phaseDateMoves?.length || inputs.removedShifts?.length);
  let moveDayDate: Date | undefined;
  let sortDates: Date[] = [];
  let bestScore = -Infinity;
  let failure = 'There is no available move day in the selected window. Check the deadline and date overrides.';

  for (let offset = -flex; offset <= flex; offset++) {
    const candidate = offset ? addWorkdays(target, offset) : target;
    const iso = toISODate(candidate);
    const moveAvailability = availability(candidate, true);
    if ((inputs.hardDeadline && iso > inputs.hardDeadline) || moveAvailability < 0) continue;
    const limit = hasFinalPack ? addWorkdays(candidate, -1) : candidate;
    // Existing moves or removals can change the generated order. In that
    // case validate the real dates once those edits have been applied.
    if (!isInbound && !hasManualDates && lastVisitDate >= limit) {
      const visit = includePhase2 ? 'Second visit' : 'First visit';
      failure = visit + ' on ' + toISODate(lastVisitDate) + ' cannot fit before '
        + (hasFinalPack ? 'final pack' : 'move day') + ' on ' + toISODate(limit)
        + '. Choose an earlier start or a later move date.';
      continue;
    }
    const preferred: Date[] = [];
    const open: Date[] = [];
    for (let cur = addWorkdays(lastVisitDate, 1); cur < limit && preferred.length < sortDayCount; cur = addWorkdays(cur, 1)) {
      const count = availability(cur);
      if (count > 0 || (!teamMembers.length && count === 0)) preferred.push(cur);
      else if (count === 0) open.push(cur);
    }
    const dates = preferred.concat(open.slice(0, sortDayCount - preferred.length)).sort((a, b) => +a - +b);
    if (dates.length < sortDayCount) {
      failure = 'Only ' + dates.length + ' of ' + sortDayCount + ' sort and pack days fit before '
        + (hasFinalPack ? 'final pack' : 'move day') + ' on ' + toISODate(limit)
        + '. Allow more workdays or review packing hours.';
      continue;
    }
    const score = moveAvailability * (flex + 1) - Math.abs(offset);
    if (score > bestScore) {
      moveDayDate = candidate;
      sortDates = dates;
      bestScore = score;
    }
  }
  if (!moveDayDate) throw new Error(failure);
  const finalPackDayDate = addWorkdays(moveDayDate, -1);

  /*
   * Cleanout is sized by its budget rather than by a toggle and a template.
   *
   * The dispersal allowance is what was sold, so it decides both whether there
   * is a cleanout at all and how much of one: hours left after any auction
   * commitments are spread over as many days as it takes at the phase's own
   * daily maximum. No hours, no cleanout.
   */
  /*
   * The dispersal allowance, spent in priority order.
   *
   * Pickup day and its prep are fixed: if there is an auction, the buyers turn
   * up on a date and a crew has to be there, so they are a floor in the same way
   * AM Move Day is. Lot prep is the part that flexes — the lot count says what
   * it is worth, but the allowance says what was sold, so it takes the smaller
   * of the two. Cleanout then gets whatever is left.
   *
   * Without this cap a big lot count quietly booked days nobody had paid for:
   * 300 lots at 18 min each is 90 hours of prep against a 40-hour allowance.
   */
  const dispersalPool = poolBudget(phaseBudgets, 'dispersal');
  const auctionPickupHours = auction.enabled ? AUCTION_PICKUP_HOURS * AUCTION_PICKUP_TEAM_SIZE : 0;
  const pickupPrepTemplate = phaseTemplates.find((t) => t.id === 'phase-pickup-prep');
  const auctionPickupPrepHours = auction.enabled
    ? (pickupPrepTemplate?.minHours ?? 3) * (pickupPrepTemplate?.minTeamSize ?? 3)
    : 0;

  const lotPrepBudget = Math.max(0, dispersalPool - auctionPickupHours - auctionPickupPrepHours);
  const auctionEstHours = Math.min(auctionEstHoursRaw, lotPrepBudget);
  const cleanoutBudget = Math.max(0, lotPrepBudget - auctionEstHours);
  const cleanoutTeam = templateSize('phase-6', 2);
  const cleanoutMaxPerPerson = phaseTemplates.find((t) => t.id === 'phase-6')?.maxHours ?? 6;

  const cleanoutDates: string[] = [];
  let cleanoutHoursPerPerson = 0;
  if (!isInbound && cleanoutBudget > 0 && cleanoutTeam > 0) {
    const perDay = cleanoutTeam * cleanoutMaxPerPerson;
    // Half-hours are the finest granularity the rest of the app shows, so the
    // per-person figure is floored to one: rounding it up bought hours the
    // allowance didn't have. Day count is capped at what the budget can pay for
    // at that minimum, so a small allowance means fewer days, not free ones.
    const affordableDays = Math.floor(cleanoutBudget / (cleanoutTeam * 0.5));
    if (affordableDays >= 1) {
      const dayCount = Math.min(Math.max(1, Math.ceil(cleanoutBudget / perDay)), affordableDays);
      cleanoutHoursPerPerson = Math.max(
        0.5,
        Math.floor((cleanoutBudget / (dayCount * cleanoutTeam)) * 2) / 2
      );
      let cur = cleanout.startDate ? parseISO(cleanout.startDate) : addWorkdays(moveDayDate, 2);
      for (let i = 0; i < dayCount; i++) {
        cleanoutDates.push(toISODate(cur));
        cur = addWorkdays(cur, 1);
      }
    }
  }

  // Auction dates and lot prep scheduling
  let auctionLotOrg: string | null = null;
  let auctionStart: string | null = null;
  let auctionPickupPrep: string | null = null;
  let auctionPickup: string | null = null;
  const lotPrepDates: string[] = [];
  interface LotPrepDay { date: string; hoursPerPerson: number | undefined; teamSizeOverride?: number }
  const lotPrepSchedule: LotPrepDay[] = [];

  if (!isInbound && auction.enabled) {
    const lotOrgDate = addWorkdays(moveDayDate, 8);
    auctionLotOrg = toISODate(lotOrgDate);

    const auctionStartDate = (() => {
      let d = addWorkdays(moveDayDate, 10);
      while (d.getDay() !== 1) d = addDays(d, 1);
      return d;
    })();
    auctionStart = toISODate(auctionStartDate);

    // Pickup Day = first Friday that is at least 13 calendar days after lot prep start
    let pickupDayDate = addDays(new Date(lotOrgDate), 13);
    while (pickupDayDate.getDay() !== 5) pickupDayDate = addDays(pickupDayDate, 1);
    auctionPickup = toISODate(pickupDayDate);
    auctionPickupPrep = toISODate(addDays(pickupDayDate, -1));

    // Lot Prep scheduling — driven by auction estimate (auctionEstHours)
    if (auctionEstHours > 0) {
      const ctLotPrep = phaseTemplates.find((t) => t.id === 'phase-lot-prep');
      const teamSize = ctLotPrep?.minTeamSize ?? AUCTION_PREP_TEAM_SIZE;
      const maxHoursPerPerson = ctLotPrep?.maxHours ?? 6;
      const capacityPerDay = teamSize * maxHoursPerPerson;
      const daysNeeded = Math.max(1, Math.ceil(auctionEstHours / capacityPerDay));
      let remaining = auctionEstHours;
      let cur = new Date(lotOrgDate);
      for (let i = 0; i < daysNeeded && remaining > 0.05; i++) {
        const hoursPerPerson = Math.min(maxHoursPerPerson, Math.round((remaining / teamSize) * 10) / 10);
        const dateStr = toISODate(cur);
        lotPrepDates.push(dateStr);
        lotPrepSchedule.push({ date: dateStr, hoursPerPerson, teamSizeOverride: teamSize });
        remaining -= hoursPerPerson * teamSize;
        cur = addWorkdays(cur, 1);
      }
    }
  }

  const suggestedDates: SuggestedDates = isInbound
    ? {
        firstVisit: '',
        secondVisit: '',
        sortDays: [],
        finalPackDay: '',
        moveDay: toISODate(moveDayDate),
        cleanoutDays: [],
        lotPrepDays: [],
        auctionLotOrg: null,
        auctionStart: null,
        auctionPickupPrep: null,
        auctionPickup: null,
      }
    : {
        firstVisit: toISODate(firstVisitDate),
        secondVisit: toISODate(secondVisitDate),
        sortDays: sortDates.map(toISODate),
        finalPackDay: toISODate(finalPackDayDate),
        moveDay: toISODate(moveDayDate),
        cleanoutDays: cleanoutDates,
        lotPrepDays: lotPrepDates,
        auctionLotOrg,
        auctionStart,
        auctionPickupPrep,
        auctionPickup,
      };


  // ── 3. Build list of (phaseId, date, role, shift) tasks ─────────────────────

  interface Task {
    shiftId: string;
    entryId?: string;
    assignedMember?: string | null;
    phaseId: string;
    phaseName: string;
    date: string;
    role: RoleType;
    shift: 'AM' | 'PM' | 'Full Day';
    hours: number;
    isLocked?: boolean;
    teamSizeOverride?: number;
    shiftFlexible: boolean; // true when phase shift is 'client-pref' — can flip AM↔PM to avoid conflicts
  }

  const tasks: Task[] = [];
  const occupied = new Set<string>();
  function reserveShift(phaseId: string, date: string, name: string) {
    const key = date + '/' + phaseId;
    if (occupied.has(key)) throw new Error('Two shifts for ' + name + ' would overlap on ' + date + '. Move one of them before regenerating.');
    occupied.add(key);
  }

  function addPhaseOnDate(
    phaseId: string,
    date: Date,
    teamSizeOverride?: number,
    hoursOverride?: number,
    rolesOverride?: Array<{ role: RoleType; isLocked?: boolean }>
  ) {
    const template = phaseTemplates.find((p) => p.id === phaseId);
    if (!template) return;

    // Resolve every move against its original date. Sequential moves would
    // otherwise carry two visits when one is moved into a vacated slot.
    const originalDate = toISODate(date);
    const generatedId = 'generated:' + phaseId + ':' + originalDate;
    const move = inputs.phaseDateMoves?.find((m) => m.phaseId === phaseId && m.originalDate === originalDate);
    const dateStr = move?.newDate ?? originalDate;
    // A different visit can occupy the original slot of a deleted visit.
    // Check its identity before looking up any edits at the destination.
    if (inputs.removedShifts?.some((r) => r.shiftId ? r.shiftId === generatedId : r.phaseId === phaseId && r.date === originalDate)) return;
    const edit = inputs.shiftEdits?.find((e) => e.shiftId === generatedId)
      ?? inputs.shiftEdits?.find((e) => !e.shiftId?.startsWith('generated:') && e.phaseId === phaseId && e.date === dateStr);
    const shiftId = edit?.shiftId ?? generatedId;
    reserveShift(phaseId, dateStr, template.name);
    const overrideShift = dateSlots.get(dateStr);
    const shift = edit?.shift ?? resolveShift(
      template.shift,
      template.isAM,
      template.isPM,
      clientTimePreference,
      overrideShift
    );

    // A roles override names the crew outright, so the template's size bounds
    // don't apply to it — inbound move day runs three on a two-person template.
    const rawSize = teamSizeOverride ?? rolesOverride?.length ?? template.minTeamSize;
    const size = rolesOverride
      ? rawSize
      : Math.min(Math.max(rawSize, template.minTeamSize), template.maxTeamSize);
    // Build role list, padding with Specialist if size > the named roles
    const roles: Array<{ role: RoleType; isLocked?: boolean }> = [
      ...(rolesOverride ?? template.roles),
    ];
    while (roles.length < size) {
      roles.push({ role: 'Specialist' });
    }

    const shiftFlexible = template.shift === 'client-pref' && !edit?.shift && !overrideShift && !inputs.shiftStartTimes?.some((t) => t.date === dateStr && t.phaseId === phaseId);
    const crew = edit?.roles?.map((role) => ({ role, isLocked: roles.find((r) => r.role === role)?.isLocked })) ?? roles.slice(0, size);
    for (const [index, roleSpec] of crew.entries()) {
      tasks.push({
        phaseId,
        shiftId,
        entryId: edit?.entryIds?.[index],
        assignedMember: edit?.assigned?.[index],
        phaseName: template.name,
        date: dateStr,
        role: roleSpec.role,
        shift,
        hours: edit?.hours ?? hoursOverride ?? template.minHours,
        isLocked: roleSpec.isLocked,
        teamSizeOverride: crew.length,
        shiftFlexible,
      });
    }
  }

  if (isInbound) {
    // Inbound: the two move-day shifts and nothing else.
    addPhaseOnDate('phase-5-1', moveDayDate, undefined, undefined, [
      { role: 'PM', isLocked: true },
      { role: 'Assist PM', isLocked: true },
      { role: 'Specialist' },
    ]);
    addPhaseOnDate('phase-5-2', moveDayDate, 2);
  } else {
  // Phase 1 – First Visit (always required)
  addPhaseOnDate('phase-1', firstVisitDate);

  // Phase 2 – Second Visit (if budget allows)
  if (includePhase2) addPhaseOnDate('phase-2', secondVisitDate);

  // Phase 3 – Sort and Pack (budget-scaled team size)
  for (const sd of sortDates) {
    addPhaseOnDate('phase-3', sd, actualSortTeamSize > 0 ? actualSortTeamSize : 1);
  }

  // Phase 4-1 – AM Final Pack (if budget allows)
  if (includePhase41) addPhaseOnDate('phase-4-1', finalPackDayDate);

  // Phase 4-2 – PM Final Pack (last resort — only if budget remains)
  if (includePhase42) addPhaseOnDate('phase-4-2', finalPackDayDate, preMoveActual);

  // Phase 5-1 – AM Move Day (always required)
  addPhaseOnDate('phase-5-1', moveDayDate);

  // Phase 5-2 – PM Move Day (budget-scaled team size)
  if (moveDayPMActual > 0) addPhaseOnDate('phase-5-2', moveDayDate, moveDayPMActual);
  }

  // Phase 6 – Cleanout, as many days as its budget buys
  for (const dateStr of cleanoutDates) {
    addPhaseOnDate('phase-6', parseISO(dateStr), cleanoutTeam, cleanoutHoursPerPerson);
  }

  // Lot Prep – auction only, driven by auction estimate
  for (const lp of lotPrepSchedule) {
    addPhaseOnDate('phase-lot-prep', parseISO(lp.date), lp.teamSizeOverride, lp.hoursPerPerson);
  }

  // Pickup Prep Day – 1 day before auction pickup
  if (auction.enabled && auctionPickupPrep) {
    addPhaseOnDate(
      'phase-pickup-prep',
      parseISO(auctionPickupPrep),
      phaseTemplates.find((t) => t.id === 'phase-pickup-prep')?.minTeamSize
    );
  }

  // Phase 7 – Pickup Day (if auction enabled); always 4 people × 8 hours
  if (auction.enabled && auctionPickup) {
    addPhaseOnDate('phase-7', parseISO(auctionPickup), AUCTION_PICKUP_TEAM_SIZE, AUCTION_PICKUP_HOURS);
  }

  // Apply additions after generated-shift removals so a replacement at
  // the same time survives. Keep explicitly unassigned roles open.
  for (const added of inputs.addedShifts ?? []) {
    reserveShift(added.phaseId, added.date, added.phaseName);
    const edit = inputs.shiftEdits?.find((e) => e.phaseId === added.phaseId && e.date === added.date);
    for (const [index, role] of (edit?.roles ?? added.roles).entries()) {
      tasks.push({
        phaseId: added.phaseId,
        shiftId: edit?.shiftId ?? added.shiftId ?? 'manual:' + added.phaseId + ':' + added.date,
        entryId: (edit?.entryIds ?? added.entryIds)?.[index],
        assignedMember: (edit?.assigned ?? added.assigned)?.[index],
        phaseName: added.phaseName,
        date: added.date,
        role,
        shift: edit?.shift ?? added.shift,
        hours: edit?.hours ?? added.hours,
        shiftFlexible: false,
      });
    }
  }

  // Ensure move-day tasks are assigned before cleanout/pickup regardless of date
  const PHASE_PRIORITY: Record<string, number> = {
    'phase-1': 0, 'phase-2': 1, 'phase-3': 2,
    'phase-4-1': 3, 'phase-4-2': 4,
    'phase-5-1': 5, 'phase-5-2': 6,
    'phase-6': 7, 'phase-lot-prep': 8, 'phase-pickup-prep': 9, 'phase-7': 10,
  };
  tasks.sort((a, b) => (PHASE_PRIORITY[a.phaseId] ?? 5) - (PHASE_PRIORITY[b.phaseId] ?? 5));

  // ── 5. Assign team members ────────────────────────────────────────────────────

  const { entries, lockedPM, lockedAssistPM } = assignShifts(
    tasks, inputs, teamMembers, bookings, () => makeId('entry')
  );
  const dayMap = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    if (!dayMap.has(entry.date)) dayMap.set(entry.date, []);
    dayMap.get(entry.date)!.push(entry);
  }
  const grouped: ScheduleDay[] = Array.from(dayMap.keys()).sort().map((date) => ({
    date, label: formatDateLabel(date), entries: dayMap.get(date)!,
  }));
  const phaseIssue = validatePhaseDates(inputs, grouped);
  if (phaseIssue) throw new Error(phaseIssue);
  // Keep the requested assignment on inputs for later regeneration, but a
  // saved request cannot put someone on time off back onto a fresh schedule.
  const days = reviewedDays(grouped, inputs, teamMembers, bookings).map((day) => ({
    ...day,
    entries: day.entries.map((entry): ScheduleEntry => entry.status === 'conflict'
      ? { ...entry, assignedMember: null, assignedMemberName: null, status: 'needs-assignment' }
      : entry),
  }));
  return {
    days,
    ...scheduleTotals(days, teamMembers, totalBudgetedHours(phaseBudgets), bookings),
    lockedPM,
    lockedAssistPM,
    suggestedDates: deriveSuggestedDates(days, suggestedDates),
  };
}
