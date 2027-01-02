import type { TeamMember } from '../types';
import { validOverride } from './availability';

interface TeamDraft {
  base: TeamMember[];
  edited: TeamMember[];
}

// A round trip through JSONB can change property order. Keep array order
// meaningful (especially the order of people in the roster).
export function sameRoster(a: TeamMember[], b: TeamMember[]) {
  if (a === b) return true;
  const snapshot = (members: TeamMember[]) => JSON.stringify(members.map((member) => ({
    ...member,
    availability: { ...member.availability, overrides: member.availability?.overrides ?? [] },
    experience: member.experience ?? { packAndSort: 'Average', cleanout: 'Average' },
    timeOff: member.timeOff ?? [],
  })), (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0))
    : value);
  return snapshot(a) === snapshot(b);
}

function isRoster(rows: unknown): rows is TeamMember[] {
  return Array.isArray(rows) && rows.every((row) => row && typeof row.id === 'string'
    && typeof row.name === 'string' && row.availability && row.phaseRoles
    && (row.availability.overrides === undefined ||
      (Array.isArray(row.availability.overrides) && row.availability.overrides.every(validOverride)))
    && (!row.timeOff || (Array.isArray(row.timeOff) && row.timeOff.every((period: unknown) =>
      period && typeof period === 'object' && 'startDate' in period && 'endDate' in period))));
}

/** Keep incomplete edits out of the saved roster and the sync queue. */
export function openTeamDraft(owner: string) {
  const key = 'st-planner-team-draft-v1:' + owner;
  let previous: string | null = null;
  let draft: TeamDraft | null = null;
  try {
    previous = localStorage.getItem(key);
    const data = previous && JSON.parse(previous);
    if (isRoster(data?.base) && isRoster(data.edited)) draft = data;
  } catch { /* Browser storage unavailable or invalid. */ }

  function write(next: TeamDraft | null) {
    try {
      // Another open tab might have saved, discarded or edited its draft.
      if (localStorage.getItem(key) !== previous) return false;
      const value = next ? JSON.stringify(next) : null;
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      previous = value;
      return true;
    } catch {
      return false;
    }
  }
  return { draft, write };
}
