import { useLayoutEffect, useRef, useState } from 'react';
import type { AvailabilityOverride, TeamMember } from '../types';
import { availabilityLabel, datesOverlap, overrideError, validOverride, weekdays } from '../lib/availability';
import { newlyUnavailable } from '../lib/availabilityImpact';
import { formatDateLabel, shiftTimeRange, toISODate } from '../lib/dateUtils';
import { equal } from '../lib/sameStoredValue';
import { useApp } from '../store/AppContext';

type Props = { member: TeamMember; onChange: (member: TeamMember) => void };
type Edit = { original?: AvailabilityOverride; remove?: boolean };
const field = 'block mt-1 w-full min-w-0 max-w-full min-h-11 px-2 text-base font-normal text-teal-950 bg-white rounded-lg border border-ios-gray-300';
const dates = (o: AvailabilityOverride) => {
  const label = (date: string) => formatDateLabel(date) + ', ' + date.slice(0,4);
  return label(o.startDate) + (o.endDate !== o.startDate ? ' – ' + label(o.endDate) : '');
};
const hours = (o: AvailabilityOverride) => o.slot === 'AM' ? 'Morning only' : o.slot === 'PM' ? 'Afternoon only' :
  availabilityLabel({slot:o.slot,override:o});

function AvailabilityEditor({ member, onChange, edit: { original, remove }, close }: Props & { edit: Edit; close: () => void }) {
  const { state } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const conflictList = useRef<HTMLDivElement>(null);
  const today = toISODate(new Date());
  const [id] = useState(() => original?.id ?? crypto.randomUUID());
  const [start, setStart] = useState(original?.startDate ?? today);
  const [end, setEnd] = useState(original?.endDate ?? today);
  const [range, setRange] = useState(!!original && original.startDate !== original.endDate);
  const [days, setDays] = useState(original?.days ?? weekdays);
  const [slot, setSlot] = useState<AvailabilityOverride['slot']>(original?.slot ?? 'Unavailable');
  const [from, setFrom] = useState(original?.startTime ?? state.shiftTimes.am);
  const [to, setTo] = useState(original?.endTime ?? '17:00');
  const [note, setNote] = useState(original?.note ?? '');
  const existing = member.availability.overrides ?? [];
  const selection = weekdays.filter(day => days.includes(day));
  const change: AvailabilityOverride = {
    id, startDate:start, endDate:range ? end : start, slot,
    ...(range && days.length !== weekdays.length ? {days:selection} : {}),
    ...(slot === 'Custom' ? {startTime:from, endTime:to} : {}),
    ...(note.trim() ? {note:note.trim()} : {}),
  };
  const error = original && !equal(existing.find(o => o.id === id),original)
    ? 'This entry changed on another device. Cancel and review the latest version.'
    : remove ? '' : overrideError(change,existing);
  const overlapsLeave = !remove && !error && member.timeOff?.some(period => datesOverlap(period,change));
  const overrides = existing.filter(o => o.id !== id);
  if (!remove) overrides.push(change);
  const next = { ...member, availability: { ...member.availability, overrides } };
  const conflicts = error ? [] : newlyUnavailable(state, member, next, today);
  const cutoff = shiftTimeRange('PM',0,state.shiftTimes);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label="Temporary availability" onCancel={close}
      className="fixed inset-0 !m-auto w-[min(94vw,480px)] max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-teal-950 backdrop:bg-black/40">
      <form className="flex flex-col max-h-[90dvh]" onSubmit={e => {
        e.preventDefault();
        if (!error) { onChange(next); close(); }
      }}>
        <header className="shrink-0 border-b border-ios-gray-200 px-4 py-3">
          <h3 className="font-bold text-lg">{remove ? 'Remove temporary change?' : 'Temporary availability'}</h3>
          <p className="text-sm truncate">{member.name}</p>
        </header>
        {conflicts.length > 0 && <button type="button" aria-live="polite"
          onClick={() => { conflictList.current?.focus(); conflictList.current?.scrollIntoView({ block: 'start' }); }}
          className="shrink-0 min-h-11 text-left px-4 bg-amber-50 text-amber-950 text-sm font-semibold underline">
          {conflicts.length} {conflicts.length === 1 ? 'shift needs' : 'shifts need'} review
        </button>}
        <div className="min-h-0 overflow-y-auto p-4 space-y-4 text-sm">
          {remove && original ? <p>{dates(original)} · {original.days?.join(', ')} {hours(original)}. The regular week and any time off will apply.</p> : <>
            <div className="grid grid-cols-2 rounded-xl bg-ios-gray-100 p-1">
              {['One day','Date range'].map((choice,i) => <button key={choice} type="button" aria-pressed={range === !!i}
                onClick={() => { setRange(!!i); if (end < start) setEnd(start); }}
                className={'min-h-10 rounded-lg font-semibold ' + (range === !!i ? 'bg-white text-teal-900 shadow-sm' : 'text-ios-gray-600')}>{choice}</button>)}
            </div>
            <div className={'grid gap-3 ' + (range ? 'sm:grid-cols-2' : '')}>
              <label className="font-semibold min-w-0">{range ? 'Start date' : 'Date'}
                <input type="date" className={field} required value={start} onChange={e => {
                  const nextStart = e.target.value;
                  if (!range || start === end || !end) setEnd(nextStart);
                  setStart(nextStart);
                }} />
              </label>
              {range && <label className="font-semibold min-w-0">End date
                <input type="date" className={field} required min={start} value={end} onChange={e => setEnd(e.target.value)} />
              </label>}
            </div>
            {range && <fieldset>
              <legend className="font-semibold">Apply on</legend>
              <div className="flex gap-4 text-teal-700">
                <button type="button" className="min-h-10 font-semibold" onClick={() => setDays(weekdays)}>Every day</button>
                <button type="button" className="min-h-10 font-semibold" onClick={() => setDays(weekdays.slice(0,5))}>Mon–Fri</button>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-7 gap-1">
                {weekdays.map(day => <button type="button" key={day} aria-pressed={days.includes(day)}
                  onClick={() => setDays(days.includes(day) ? days.filter(d => d !== day) : [...days,day])}
                  className={'rounded-lg border font-semibold min-h-11 ' + (days.includes(day)
                    ? 'bg-teal-700 text-white border-teal-700' : 'bg-white text-ios-gray-600 border-ios-gray-300')}>{day}</button>)}
              </div>
            </fieldset>}
            <label className="font-semibold block">Availability
              <select aria-label="Availability" className={field} value={slot} onChange={e => setSlot(e.target.value as AvailabilityOverride['slot'])}>
                <option value="Unavailable">Unavailable</option>
                <option value="Full Day">Full day</option>
                <option value="AM">Morning only</option>
                <option value="PM">Afternoon only</option>
                <option value="Custom">Custom hours</option>
              </select>
            </label>
            {slot === 'Custom' ? <div className="grid grid-cols-2 gap-2">
              <label className="font-semibold min-w-0">Available from
                <input type="time" required className={field} value={from} onChange={e => setFrom(e.target.value)} />
              </label>
              <label className="font-semibold min-w-0">Until
                <input type="time" required className={field} value={to} onChange={e => setTo(e.target.value)} />
              </label>
            </div> : (slot === 'AM' || slot === 'PM') && <p className="text-ios-gray-600">
              Shifts must {slot === 'AM' ? 'end by ' : 'start at or after '}{cutoff}.</p>}
            <label className="font-semibold block">Note (optional)
              <input type="text" className={field} maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
            </label>
          </>}
          {conflicts.length > 0 && <div ref={conflictList} tabIndex={-1} className="text-amber-950 bg-amber-50 rounded-lg p-3 space-y-1">
            <p>These assignments will stay in place. Review them in Weekly staffing.</p>
            {conflicts.map((c,i) => <p key={i} className="border-t border-amber-200 pt-1 break-words">
              {c.project} · {c.draft ? 'Draft' : 'Published'}<br />{formatDateLabel(c.date)} · {c.time}</p>)}
          </div>}
          <p className="text-xs text-ios-gray-600">Save on the Team page to share this change.</p>
        </div>
        {error && <p role="alert" className="shrink-0 px-4 py-2 bg-red-50 text-sm text-red-700">{error}</p>}
        {overlapsLeave && <p className="shrink-0 px-4 py-2 text-sm text-amber-900 bg-amber-50" role="status">
          Time off takes priority on overlapping dates.</p>}
        <footer className="flex gap-2 p-3 border-t border-ios-gray-200 shrink-0">
          <button type="button" className="min-h-11 px-4 font-semibold text-teal-800" onClick={close}>Cancel</button>
          <button type="submit" disabled={!!error} className={'flex-1 min-h-11 px-2 rounded-xl text-white font-semibold disabled:opacity-50 ' +
            (remove ? 'bg-red-700' : 'bg-teal-700')}>{remove ? 'Remove change' : 'Apply change'}</button>
        </footer>
      </form>
    </dialog>
  );
}

export function TemporaryAvailability({member,onChange}: Props) {
  const [edit,setEdit] = useState<Edit>();
  const today = toISODate(new Date());
  const changes = (member.availability.overrides ?? []).filter(validOverride).sort((a,b) => a.startDate.localeCompare(b.startDate));
  const past = changes.filter(o => o.endDate < today);
  const row = (o: AvailabilityOverride) => <div key={o.id} className="rounded-xl border border-ios-gray-200 bg-white px-3 pt-3 text-sm break-words">
    <p className="font-semibold text-teal-900">{hours(o)}{o.days && ' · ' + o.days.join(', ')}</p>
    <p className="text-ios-gray-700">{dates(o)}</p>
    {o.note && <p className="text-ios-gray-600">{o.note}</p>}
    {member.timeOff?.some(leave => datesOverlap(o,leave)) && <p className="text-amber-800">Time off takes priority on overlapping dates.</p>}
    <div className="flex items-center gap-4">
      <button type="button" onClick={() => setEdit({original:o})} className="min-h-11 text-teal-700 font-semibold">Edit</button>
      <button type="button" onClick={() => setEdit({original:o,remove:true})} className="min-h-11 text-red-700 font-semibold">Remove</button>
    </div>
  </div>;
  return <section className="space-y-2" aria-label="Temporary availability">
    <h4 className="text-xs font-semibold text-ios-gray-600 uppercase tracking-wide">Temporary availability</h4>
    <p className="text-sm text-ios-gray-600">Change one day or a date range. Regular hours resume automatically.</p>
    {changes.filter(o => o.endDate >= today).map(row)}
    {past.length > 0 && <details className="space-y-2">
      <summary className="text-sm text-ios-gray-600 cursor-pointer py-2">Past changes ({past.length})</summary>
      {past.reverse().map(row)}
    </details>}
    <button type="button" className="min-h-11 rounded-xl bg-teal-50 text-teal-800 font-semibold text-sm px-3 border border-teal-200 w-full"
      onClick={() => setEdit({})}>Add temporary availability</button>
    {edit && <AvailabilityEditor member={member} onChange={onChange} edit={edit} close={() => setEdit(undefined)} />}
  </section>;
}
