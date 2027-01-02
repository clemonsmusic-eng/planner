import { PHASE_TEMPLATES } from './data';
import { availabilityLabel, validOverride } from './availability';
import type { PhaseId, TeamMember } from '../types';

export interface TeamDifference {
  key: string;
  label: string;
  local: string;
  shared: string;
  apply: (target: TeamMember) => void;
}

/** Use the actual dates and hours so two periods with equal counts can be told apart. */
export function temporaryAvailabilityLines(availability?: TeamMember['availability']) {
  const rows = availability?.overrides;
  if (!Array.isArray(rows)) return [];
  return rows.filter(validOverride).map(row => {
    const range = row.startDate === row.endDate ? row.startDate : row.startDate + ' – ' + row.endDate;
    const hours = availabilityLabel({ slot: row.slot, override: row });
    return [range, row.days?.join(', '), hours, row.note].filter(Boolean).join(' · ');
  });
}

/** A deliberate field-by-field recovery from an unjoined device. Never infer deletions. */
export function teamDifferences(local: TeamMember, shared: TeamMember) {
  if (local.id !== shared.id) throw new Error('These are different team members.');
  const differences: TeamDifference[] = [];
  function compare(key: string, label: string, here: string, there: string, apply: TeamDifference['apply']) {
    if (here !== there) differences.push({ key, label, local: here || 'None', shared: there || 'None', apply });
  }
  for (const [key, label] of [
    ['name', 'Name'], ['minHoursPerWeek', 'Minimum hours'], ['maxHoursPerWeek', 'Maximum hours'],
    ['isPriority', 'Priority'],
  ] as const) {
    compare(key, label, String(local[key]), String(shared[key]), (member) => {
      Object.assign(member, { [key]: local[key] });
    });
  }
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const) {
    const value = local.availability[day];
    if (value) compare('day-' + day, day + ' availability', value, shared.availability[day], (member) => {
      member.availability = { ...member.availability, [day]: value };
    });
  }
  // Weekly slots and temporary changes can be recovered independently.
  compare('availabilityOverrides', 'Temporary availability (full list)',
    temporaryAvailabilityLines(local.availability).join(' / '),
    temporaryAvailabilityLines(shared.availability).join(' / '), (member) => {
      member.availability = { ...member.availability, overrides: local.availability.overrides ?? [] };
    });
  for (const { id, name } of PHASE_TEMPLATES) {
    const roles = local.phaseRoles[id as PhaseId];
    const display = (r: typeof roles) => Array.isArray(r) ? r.join(', ') : r;
    if (roles) compare(id, name, display(roles), display(shared.phaseRoles[id as PhaseId]), (member) => {
      member.phaseRoles = { ...member.phaseRoles, [id]: roles };
    });
  }
  for (const key of ['packAndSort', 'cleanout'] as const) {
    const value = local.experience?.[key] ?? 'Average';
    compare(key, key === 'packAndSort' ? 'Pack & Sort experience' : 'Cleanout experience',
      value, shared.experience?.[key] ?? 'Average', (member) => {
        member.experience = { ...(member.experience ?? { cleanout: 'Average', packAndSort: 'Average' }), [key]: value };
      });
  }
  const periods = (member: TeamMember) => (member.timeOff ?? []).map((t) =>
    [t.startDate, t.endDate, t.note].filter(Boolean).join(' · ')).join(' / ');
  compare('timeOff', 'Time off (full list)', periods(local), periods(shared), (member) => {
    member.timeOff = local.timeOff ?? [];
  });
  return differences;
}
