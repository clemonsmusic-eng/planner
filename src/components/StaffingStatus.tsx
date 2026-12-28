import type { ScheduleResult } from '../types';
import { staffingSummary } from '../lib/staffing';

export function StaffingStatus({ schedule }: { schedule: ScheduleResult }) {
  const { open, conflicts, overMax } = staffingSummary(schedule);
  const messages = [
    open && open + ' open ' + (open === 1 ? 'role' : 'roles'),
    conflicts && conflicts + ' ' + (conflicts === 1 ? 'conflict' : 'conflicts'),
    overMax && overMax + ' over weekly limit',
  ].filter(Boolean);
  const empty = !schedule.days.some(d => d.entries.length);
  return (
    <p className={'text-xs font-semibold ' + (messages.length ? 'text-amber-800' : empty ? 'text-ios-gray-500' : 'text-teal-700')}>
      {empty ? 'No shifts' : messages.length ? 'Crew · ' + messages.join(' · ') : 'Fully staffed'}
    </p>
  );
}
