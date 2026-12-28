import { isValid, parseISO } from 'date-fns';
import type { ProjectInputs, ScheduleDay, ScheduleEntry, ScheduleResult } from '../types';
import { totalBudgetedHours } from './budgets';

function validDay(value: string | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value));
}

/** Validate before date arithmetic or locking any inputs. Historical saves do not generate a plan. */
export function validateScheduleInputs(inputs: ProjectInputs): string | null {
  const { targetMoveDate, earliestStartDate, hardDeadline, moveType, phaseBudgets } = inputs;
  const inbound = moveType === 'Inbound';
  if (!validDay(targetMoveDate)) return 'Enter a valid target move date.';
  if (!inbound && !validDay(earliestStartDate)) return 'Enter a valid earliest start date.';
  if (!inbound && earliestStartDate >= targetMoveDate) return 'The first visit must be before move day. Choose an earlier start or a later move date.';
  if (hardDeadline && !validDay(hardDeadline)) return 'Enter a valid hard deadline or clear it.';
  if (hardDeadline && targetMoveDate > hardDeadline) return 'The target move date is after the hard deadline.';
  if (!inbound && inputs.cleanout?.startDate && !validDay(inputs.cleanout.startDate)) return 'Enter a valid cleanout start date or clear it.';
  if (Object.values(phaseBudgets ?? {}).some((value) => !Number.isFinite(value) || value < 0)) return 'Budgeted hours must be zero or greater.';
  if (!inbound && !totalBudgetedHours(phaseBudgets)) return 'Enter budgeted hours before generating a schedule.';
  const overrides = new Set<string>();
  for (const item of inputs.dateOverrides ?? []) {
    if (!validDay(item.date)) return 'Enter the date for each override or remove the unused override.';
    if (overrides.has(item.date)) return 'Keep only one availability override for ' + item.date + '.';
    overrides.add(item.date);
  }
  for (const change of inputs.phaseDateMoves ?? []) {
    if (!validDay(change.originalDate) || !validDay(change.newDate)) return 'A moved shift has an invalid date.';
  }
  for (const shift of [...(inputs.addedShifts ?? []), ...(inputs.shiftEdits ?? [])]) {
    if (!validDay(shift.date)) return 'An edited shift has an invalid date.';
    if (shift.hours !== undefined && (!Number.isFinite(shift.hours) || shift.hours <= 0)) return 'Check shift hours on ' + shift.date + '.';
  }
  return null;
}

const stages = [
  { name: 'First visit', ids: ['phase-1'] },
  { name: 'Second visit', ids: ['phase-2'] },
  { name: 'Sort and pack', ids: ['phase-3'] },
  { name: 'Final pack', ids: ['phase-4-1', 'phase-4-2'] },
  { name: 'Move day', ids: ['phase-5-1', 'phase-5-2'] },
];

/** Compare actual days after moves, additions and removals. A phase can have several visits. */
export function validatePhaseDates(inputs: ProjectInputs, days: ScheduleDay[]): string | null {
  const ranges = new Map<string, { first: string; last: string }>();
  for (const day of days) {
    if (!day.entries.length) continue;
    if (!validDay(day.date)) return 'Choose a valid date for each shift.';
    const description = day.entries[0].phaseName + ' on ' + day.date;
    if (inputs.moveType !== 'Inbound' && inputs.earliestStartDate && day.date < inputs.earliestStartDate)
      return description + ' is before the earliest start date of ' + inputs.earliestStartDate + '.';
    if (inputs.hardDeadline && day.date > inputs.hardDeadline)
      return description + ' is after the hard deadline of ' + inputs.hardDeadline + '.';
    for (const { phaseId } of day.entries) {
      const range = ranges.get(phaseId) ?? { first: day.date, last: day.date };
      if (day.date < range.first) range.first = day.date;
      if (day.date > range.last) range.last = day.date;
      ranges.set(phaseId, range);
    }
  }
  let prior: { name: string; last: string } | undefined;
  for (const stage of stages) {
    const dates = stage.ids.flatMap((id) => {
      const range = ranges.get(id);
      return range ? [range.first, range.last] : [];
    }).sort();
    if (!dates.length) continue;
    if (prior && dates[0] <= prior.last)
      return stage.name + ' on ' + dates[0] + ' must follow ' + prior.name.toLowerCase() + ' on ' + prior.last + '. Choose an earlier start or allow more time.';
    prior = { name: stage.name, last: dates[dates.length - 1] };
  }
  const move = prior?.name === 'Move day' ? prior.last : undefined;
  const cleanout = ranges.get('phase-6');
  if (move && cleanout && cleanout.first < move) return 'Cleanout on ' + cleanout.first + ' comes before move day on ' + move + '.';
  const lot = ranges.get('phase-lot-prep');
  const prep = ranges.get('phase-pickup-prep');
  const pickup = ranges.get('phase-7');
  const prepOrPickup = prep?.first ?? pickup?.first;
  if (move && lot && lot.first < move) return 'Lot prep must follow move day.';
  if (lot && prepOrPickup && lot.last > prepOrPickup) return 'Lot prep will not finish before pickup. Allow more time or adjust the lot count.';
  if (prep && pickup && prep.last >= pickup.first) return 'Pickup prep must be before pickup day.';
  return null;
}

const keyFor = ({ date, phaseId }: { date: string; phaseId: string }) => date + '/' + phaseId;

function groupShifts(schedule: ScheduleResult) {
  const groups = new Map<string, ScheduleEntry[]>();
  for (const day of schedule.days) {
    for (const entry of day.entries) {
      const key = keyFor(entry);
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }
  }
  return groups;
}

/** Human-readable changes for the confirmation dialog. Ignore regenerated row IDs. */
export function regenerationPreview(previous: ScheduleResult | null, next: ScheduleResult, inputs: ProjectInputs): string[] {
  if (!previous) return [];
  const before = groupShifts(previous);
  const after = groupShifts(next);
  const changes: string[] = [];
  const edited = new Set([
    ...(inputs.shiftEdits ?? []),
    ...(inputs.addedShifts ?? []),
    ...(inputs.shiftNotes ?? []),
    ...(inputs.shiftStartTimes ?? []),
    ...(inputs.phaseDateMoves ?? []).map((m) => ({ phaseId: m.phaseId, date: m.newDate })),
  ].map(keyFor));
  const label = (e: ScheduleEntry) => e.date + ' · ' + e.phaseName;
  const crew = (entries: ScheduleEntry[]) => entries.map((e) => e.role + ' ' + (e.assignedMemberName || 'open')).sort().join(', ');
  const hours = (entries: ScheduleEntry[]) => [...new Set(entries.map((e) => e.hours + 'h ' + e.shift))].sort().join(', ');
  let kept = 0;
  for (const [key, old] of before) {
    const current = after.get(key);
    if (!current) {
      changes.push((edited.has(key) ? 'Remove edited shift ' : 'Remove ') + label(old[0]));
      continue;
    }
    const differences: string[] = [];
    if (hours(old) !== hours(current)) differences.push(hours(old) + ' → ' + hours(current));
    if (crew(old) !== crew(current)) differences.push(crew(old) + ' → ' + crew(current));
    if (differences.length) changes.push(label(old[0]) + ' · ' + differences.join(' · '));
    else if (edited.has(key)) kept++;
  }
  for (const [key, entries] of after) {
    if (!before.has(key)) changes.push('Add ' + label(entries[0]) + ' · ' + hours(entries));
  }
  if (changes.length && kept) changes.unshift('Keep ' + kept + ' edited shift' + (kept === 1 ? '' : 's') + ' unchanged.');
  return changes;
}
