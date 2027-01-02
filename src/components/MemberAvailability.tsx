import { useState } from 'react';
import { weekdays } from '../lib/availability';
import { AVAILABILITY_SLOTS } from '../lib/data';
import { formatDateLabel, shiftTimeRange, toISODate } from '../lib/dateUtils';
import { useApp } from '../store/AppContext';
import type { AvailabilitySlot, TeamMember, TimeOffRequest } from '../types';
import { TemporaryAvailability } from './TemporaryAvailability';

type Props = { member: TeamMember; onChange: (member: TeamMember) => void };
const dayNames = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const labels = { 'Full Day': 'Full Day', AM: 'Morning', PM: 'Afternoon', Unavailable: 'Unavailable' };
const field = 'block w-full min-w-0 max-w-full min-h-11 mt-1 px-2 rounded-lg border border-ios-gray-300 bg-white text-base sm:text-sm font-normal text-teal-950';

function TimeOff({ member, onChange }: Props) {
  const [entry, setEntry] = useState<TimeOffRequest>();
  const today = toISODate(new Date());
  const periods = member.timeOff ?? [];
  const upcoming = periods.filter(t => t.endDate >= today).sort((a,b) => a.startDate.localeCompare(b.startDate));
  const past = periods.filter(t => t.endDate < today).sort((a,b) => b.endDate.localeCompare(a.endDate));
  const date = (day: string) => formatDateLabel(day) + ', ' + day.slice(0,4);

  function row(t: TimeOffRequest) {
    return (
      <div key={t.id} className="flex items-center gap-2 bg-white rounded-xl border border-ios-gray-200 pl-3 pr-2 py-1.5">
        <div className="min-w-0 flex-1 text-sm">
          {t.startDate <= today && today <= t.endDate && <p className="text-amber-800 text-xs font-semibold">On leave today</p>}
          <p className="font-medium">{date(t.startDate)}{t.startDate !== t.endDate && ' – ' + date(t.endDate)}</p>
          {t.note && <p className="break-words text-ios-gray-600">{t.note}</p>}
        </div>
        <button type="button" aria-label={`Remove ${member.name} time off from ${t.startDate} to ${t.endDate}`}
          onClick={() => onChange({ ...member, timeOff: periods.filter(period => period.id !== t.id) })}
          className="text-red-700 px-1 text-sm font-semibold min-h-11">Remove</button>
      </div>
    );
  }

  return (
    <section aria-label="Time off" className="space-y-2 min-w-0">
      <h4 className="font-semibold">Time off</h4>
      <p className="text-sm text-ios-gray-600">Time off takes priority over regular and temporary hours.</p>
      {upcoming.map(row)}
      {past.length > 0 && <details className="space-y-2">
        <summary className="text-sm text-ios-gray-600 py-2 cursor-pointer">Past time off ({past.length})</summary>
        {past.map(row)}
      </details>}
      {entry ? (
        <form className="bg-white border border-ios-gray-200 p-3 rounded-xl text-sm space-y-3"
          onSubmit={e => {
            e.preventDefault();
            if (!entry.startDate || entry.endDate < entry.startDate) return;
            onChange({ ...member, timeOff: [...periods, { ...entry, note: entry.note?.trim() || undefined }] });
            setEntry(undefined);
          }}>
          <div className="grid md:grid-cols-2 gap-2">
            <label className="min-w-0">From
              <input type="date" className={field} required aria-label={member.name + ' time off from'}
                value={entry.startDate} onChange={e => {
                  const startDate = e.target.value;
                  setEntry({ ...entry, startDate, endDate: entry.startDate === entry.endDate || startDate > entry.endDate ? startDate : entry.endDate });
                }} />
            </label>
            <label className="min-w-0">To
              <input type="date" className={field} required min={entry.startDate} aria-label={member.name + ' time off to'}
                value={entry.endDate} onChange={e => setEntry({ ...entry, endDate: e.target.value })} />
            </label>
          </div>
          <label className="block">Note (optional)
            <input className={field} aria-label={member.name + ' time off note'} value={entry.note ?? ''}
              onChange={e => setEntry({ ...entry, note: e.target.value })} />
          </label>
          <div className="flex gap-3 font-semibold">
            <button type="button" className="min-h-11 text-teal-800 px-3" onClick={() => setEntry(undefined)}>Cancel</button>
            <button type="submit" className="flex-1 min-h-11 rounded-lg bg-teal-700 text-white disabled:opacity-50"
              disabled={!entry.startDate || entry.endDate < entry.startDate}>Add</button>
          </div>
        </form>
      ) : (
        <button type="button" className="w-full min-h-11 rounded-xl border border-teal-200 bg-teal-50 px-3 text-sm font-semibold text-teal-800 hover:bg-teal-100"
          onClick={() => setEntry({ id: crypto.randomUUID(), startDate: '', endDate: '' })}>Add time off</button>
      )}
    </section>
  );
}

export function MemberAvailability({ member, onChange }: Props) {
  const { state } = useApp();
  const cutoff = shiftTimeRange('PM', 0, state.shiftTimes);
  return (
    <div className="space-y-5">
      <div className="grid gap-5 md:grid-cols-2 md:gap-8">
        <TemporaryAvailability member={member} onChange={onChange} />
        <TimeOff member={member} onChange={onChange} />
      </div>
      <div className="border-t border-ios-gray-200 pt-4">
        <fieldset>
          <legend className="font-semibold">Regular weekly availability</legend>
          <p className="mt-1 text-sm text-ios-gray-600">Morning shifts end by {cutoff}. Afternoon shifts start at or after {cutoff}.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 sm:gap-x-6 xl:grid-cols-4">
            {weekdays.map(day => (
              <label key={day} className="flex items-center justify-between gap-2 text-sm font-medium">
                {dayNames[day]}
                <select className="w-[140px] min-w-0 min-h-11 rounded-lg border border-ios-gray-300 bg-white px-2 text-base sm:text-sm"
                  aria-label={member.name + ' ' + dayNames[day] + ' availability'} value={member.availability[day]}
                  onChange={e => onChange({ ...member, availability: { ...member.availability, [day]: e.target.value as AvailabilitySlot } })}>
                  {AVAILABILITY_SLOTS.map(slot => <option key={slot} value={slot}>{labels[slot]}</option>)}
                </select>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}
