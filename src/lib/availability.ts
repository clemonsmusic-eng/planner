import type { AvailabilityOverride, AvailabilitySlot, TeamMember, TeamMemberAvailability } from '../types';

type Day = keyof TeamMemberAvailability;
export const weekdays: Day[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const slots = ['Full Day', 'AM', 'PM', 'Unavailable', 'Custom'];

function validDate(day: string) {
  if (!dateOnly.test(day)) return false;
  const stamp = Date.parse(day);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === day;
}

// Dates are local calendar labels. Use UTC day arithmetic to avoid timezone and DST offsets.
function weekdayIndex(date: string) {
  return (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
}
export function matchingDays(start: string, end: string, days: Day[] = weekdays): Day[] {
  if (!validDate(start) || !validDate(end) || start > end) return [];
  const first = weekdayIndex(start);
  const span = (Date.parse(end) - Date.parse(start)) / 86400000;
  return weekdays.filter((d, i) => days.includes(d) && (i + 7 - first) % 7 <= span);
}

type Pattern = Pick<AvailabilityOverride,'startDate'|'endDate'|'days'>;
export function datesOverlap(a: Pattern, b: Pattern) {
  const start = a.startDate > b.startDate ? a.startDate : b.startDate;
  const end = a.endDate < b.endDate ? a.endDate : b.endDate;
  return matchingDays(start, end, a.days).some(day => !b.days || b.days.includes(day));
}

export function validOverride(value: unknown): value is AvailabilityOverride {
  if (!value || typeof value !== 'object') return false;
  const o = value as AvailabilityOverride;
  return typeof o.id === 'string' && !!o.id && slots.includes(o.slot) &&
    typeof o.startDate === 'string' && typeof o.endDate === 'string' &&
    (o.note === undefined || typeof o.note === 'string') &&
    (o.days === undefined || (Array.isArray(o.days) && o.days.every(d => weekdays.includes(d)))) &&
    matchingDays(o.startDate, o.endDate, o.days).length > 0 &&
    (o.slot !== 'Custom' || (typeof o.startTime === 'string' && typeof o.endTime === 'string' &&
      clock.test(o.startTime) && clock.test(o.endTime) && o.startTime < o.endTime));
}

export function overrideError(value: AvailabilityOverride, others: AvailabilityOverride[]) {
  if (!validDate(value.startDate) || !validDate(value.endDate)) return 'Choose a valid start and end date.';
  if (value.endDate < value.startDate) return 'The end date must be on or after the start date.';
  if (!matchingDays(value.startDate, value.endDate, value.days).length) return 'Select at least one weekday within these dates.';
  if (!validOverride(value)) return 'Choose a start and a later end time on the same day.';
  const overlap = others.find(other => other.id !== value.id && datesOverlap(value, other));
  if (overlap) return 'This overlaps a temporary change from ' + overlap.startDate + ' to ' + overlap.endDate + '. Edit that change or choose different days.';
  return '';
}

export type EffectiveAvailability = { slot: AvailabilitySlot | 'Custom' | 'Time off'; override?: AvailabilityOverride };

export function availabilityForDate(member: TeamMember, date: string): EffectiveAvailability {
  if (member.timeOff?.some(t => t.startDate <= date && date <= t.endDate)) return { slot: 'Time off' };
  const day = weekdays[weekdayIndex(date)];
  const override = member.availability.overrides?.find(o =>
    o.startDate <= date && date <= o.endDate && (!o.days || o.days.includes(day)));
  return override ? { slot: override.slot, override } : { slot: member.availability[day] ?? 'Unavailable' };
}

const minutes = (time: string) => Number(time.slice(0,2)) * 60 + Number(time.slice(3,5));
function compactTime(time: string) {
  const hour = Number(time.slice(0,2));
  return String(hour % 12 || 12) + (time.endsWith(':00') ? '' : time.slice(2)) + (hour >= 12 ? 'pm' : 'am');
}

export function availabilityLabel({slot, override}: EffectiveAvailability): string {
  if (slot !== 'Custom') return slot;
  if (!override?.startTime || !override.endTime) return 'Unavailable';
  return compactTime(override.startTime) + '–' + compactTime(override.endTime);
}

// A shift has to fit entirely within the available window, including edits to its start.
export function coversShift({slot, override}: EffectiveAvailability, start: number, end: number, afternoon: string) {
  if (start < 0 || end > 1440 || end < start) return false;
  switch (slot) {
    case 'Full Day': return true;
    case 'AM': return end <= minutes(afternoon);
    case 'PM': return start >= minutes(afternoon);
    case 'Custom': return !!override?.startTime && !!override.endTime &&
      start >= minutes(override.startTime) && end <= minutes(override.endTime);
    default: return false;
  }
}
