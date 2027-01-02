import { useMemo, useState } from 'react';
import { addWeeks, format } from 'date-fns';
import { formatDateLabel, parseDate, toISODate } from '../lib/dateUtils';
import { useMediaQuery } from '../lib/useMediaQuery';
import { weeklyStaffing, type DayAvailability, type WeeklyAssignment, type WeeklyPerson } from '../lib/weeklyStaffing';
import { useApp } from '../store/AppContext';

const hours = (n: number) => Number(n.toFixed(2)) + 'h';
const dateLabel = (date: string, pattern: string) => format(parseDate(date), pattern);
const shortTime = (time: string) => time.replace(/:00/g, '').replace(/ AM/g, 'am').replace(/ PM/g, 'pm');
type OpenSchedule = (id: string) => void;

function WeekPicker({ dates, today, select }: { dates: string[]; today: string; select: (date: string) => void }) {
  const [from, to] = [dates[0], dates[6]];
  const start = dateLabel(from, from.slice(0, 4) === to.slice(0, 4) ? 'MMM d' : 'MMM d, yyyy');
  const step = (n: number) => select(toISODate(addWeeks(parseDate(from), n)));
  const arrow = 'min-h-[42px] w-10 shrink-0 flex items-center justify-center text-teal-700 hover:bg-teal-50 rounded-lg';
  return (
    <div className="flex gap-2 items-center justify-between flex-wrap">
      <div className="flex items-center justify-between flex-1 sm:flex-none bg-white border border-ios-gray-200 rounded-xl">
        <button aria-label="Previous week" className={arrow} onClick={() => step(-1)}>
          <svg className="size-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m12 4-6 6 6 6" /></svg>
        </button>
        <label className="relative flex min-h-[42px] items-center justify-center rounded-lg px-1 focus-within:ring-2 focus-within:ring-teal-500 hover:bg-teal-50 sm:min-w-[222px]">
          <span className="text-xs xs:text-[13px] sm:text-sm text-center font-semibold" aria-live="polite">{start} – {dateLabel(to, 'MMM d, yyyy')}</span>
          <svg className="size-4 ml-2 text-teal-700 shrink-0 hidden sm:block" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <rect x="2" y="4" width="16" height="14" rx="2" /><path d="M2 9h16M6 2v5m8-5v5" />
          </svg>
          <input type="date" aria-label="Jump to week containing date" value={from}
            className="absolute inset-0 size-full opacity-0 cursor-pointer"
            onClick={e => {
              try { e.currentTarget.showPicker?.(); } catch { /* Use the native date control when embedded. */ }
            }}
            onChange={e => e.target.value && select(e.target.value)} />
        </label>
        <button aria-label="Next week" className={arrow} onClick={() => step(1)}>
          <svg className="size-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m8 4 6 6-6 6" /></svg>
        </button>
      </div>
      <button onClick={() => select(today)} disabled={dates.includes(today)}
        className="min-h-[42px] rounded-lg px-2 font-semibold text-teal-700 text-[13px] hover:bg-teal-50 disabled:text-ios-gray-600">This week</button>
    </div>
  );
}

function Summary({ week }: { week: ReturnType<typeof weeklyStaffing> }) {
  const assigned = week.people.filter(p => p.hours > 0).length;
  const items = [
    { label: 'Scheduled', value: hours(week.scheduledHours), hint: assigned + ' of ' + week.people.length + ' people' },
    { label: 'Open roles', value: week.openCount, hint: hours(week.openHours) + ' unfilled', color: week.openCount > 0 && 'text-amber-800' },
    { label: 'Conflicts', value: week.conflictCount, hint: 'Affected assignments', color: week.conflictCount > 0 && 'text-rose-700' },
    { label: 'Overtime', value: hours(week.overtimeHours), hint: 'Above 40h per person', color: week.overtimeHours > 0 && 'text-amber-800' },
  ];
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-xl overflow-hidden border border-ios-gray-200 bg-ios-gray-200">
      {items.map(item => (
        <div key={item.label} className="bg-white px-3 py-2 md:px-5 md:py-3">
          <dt className="text-xs font-medium text-ios-gray-600">{item.label}</dt>
          <dd className={'font-display text-2xl md:text-3xl font-semibold tabular-nums ' + (item.color || '')}>{item.value}</dd>
          <dd className="text-[11px] md:text-xs text-ios-gray-600">{item.hint}</dd>
        </div>
      ))}
    </dl>
  );
}

function IssueList({ issues, open }: { issues: WeeklyAssignment[]; open: OpenSchedule }) {
  if (!issues.length) return null;
  return (
    <details className="bg-white border border-amber-200 overflow-hidden rounded-xl">
      <summary className="p-3 text-sm font-semibold bg-amber-50 text-amber-900 cursor-pointer hover:bg-amber-100">
        Review open roles and conflicts ({issues.length})
      </summary>
      <ul className="divide-y divide-ios-gray-200">
        {issues.map(a => (
          <li key={a.projectId + '/' + a.id}>
            <button onClick={() => open(a.projectId)} className="w-full flex items-center px-3 py-2 gap-3 text-left hover:bg-ios-gray-100">
              <span className="flex-1 min-w-0 text-xs break-words sm:grid sm:grid-cols-[150px_1fr_1fr] sm:items-center sm:gap-3">
                <span className="block text-ios-gray-600">{formatDateLabel(a.date)} · {shortTime(a.time)}</span>
                <span className="block my-1"><strong>{a.projectName}</strong>{a.draft && ' · Draft'}<br />{a.phaseName} · {a.role}</span>
                <span className={a.assignedMember ? 'text-rose-700' : 'text-amber-800'}>
                  {!a.assignedMember ? 'Open role' : a.warnings[0] || 'Assignment conflict'}
                </span>
              </span>
              <span className="font-semibold text-sm text-teal-700"><span className="hidden md:inline">Schedule </span>→</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Workload({ person }: { person: WeeklyPerson }) {
  const { member, overMax, belowMin, overtime } = person;
  const min = member.minHoursPerWeek || 0, max = member.maxHoursPerWeek || 0;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-1 font-semibold text-[13px]">
        <span className="break-words min-w-0">{member.name}</span>
        <span className={overMax ? 'text-rose-700' : 'text-teal-700'}>{hours(person.hours)}</span>
      </div>
      {max > 0 && (
        <div className="h-1 my-1.5 rounded bg-ios-gray-200 overflow-hidden">
          <div className={'h-full rounded ' + (overMax ? 'bg-rose-600' : 'bg-teal-500')} style={{ width: Math.min(100, 100 * person.hours / max) + '%' }} />
        </div>
      )}
      <div className="flex flex-wrap gap-x-2 text-[11px] text-ios-gray-600">
        <span>{min > 0 && hours(min) + ' min · '}{max > 0 ? hours(max) + ' max' : 'No maximum'}</span>
        {overMax && <span className="font-semibold text-rose-700">{hours(person.hours - max)} over limit</span>}
        {belowMin && <span className="font-medium text-amber-800">Below minimum</span>}
        {overtime > 0 && <span className="font-semibold text-amber-800">{hours(overtime)} overtime</span>}
      </div>
    </div>
  );
}

function availabilityColor(value: DayAvailability, temporary: boolean) {
  if (value === 'Time off') return 'text-violet-800 bg-violet-50';
  if (temporary) return 'text-blue-900 bg-blue-50';
  if (value === 'Unavailable') return 'text-ios-gray-600 bg-ios-gray-100';
  return 'text-teal-800 bg-teal-50';
}

/** Keep exact hours out of the narrow seven-day grid on phones. */
function TemporaryHours({ days }: Pick<WeeklyPerson, 'days'>) {
  const byHours = new Map<string, string[]>();
  for (const day of days) {
    if (!day.temporary) continue;
    const dates = byHours.get(day.availabilityText) ?? [];
    dates.push(dateLabel(day.date, 'EEE d'));
    byHours.set(day.availabilityText, dates);
  }
  if (!byHours.size) return null;
  return (
    <div className="mt-1.5 px-2 py-1.5 rounded-lg text-xs bg-blue-50 text-blue-900">
      <p className="font-semibold">Temporary availability</p>
      {[...byHours].map(([label, dates]) => (
        <p key={label}>{dates.join(', ')} · <span className="whitespace-nowrap font-medium">{label}</span></p>
      ))}
    </div>
  );
}

function Shift({ shift: a, open, compact }: { shift: WeeklyAssignment; open: OpenSchedule; compact?: boolean }) {
  const conflict = a.status === 'conflict';
  const title = [formatDateLabel(a.date), a.time, a.projectName, a.phaseName, a.role, ...a.warnings].join(' · ');
  return (
    <button type="button" onClick={() => open(a.projectId)} title={title} aria-label={'Open schedule for ' + title}
      className={'block text-left w-full break-words min-h-[44px] rounded-md border px-1.5 py-1 hover:shadow-sm hover:underline ' +
        (conflict ? 'text-rose-800 border-rose-200 bg-rose-50' : a.draft ? 'text-indigo-800 border-indigo-200 bg-indigo-50' : 'text-teal-900 border-teal-200 bg-white')}>
      <span className="block font-semibold">{!compact && dateLabel(a.date, 'EEE d') + ' · '}{a.projectName}{a.draft && ' · Draft'}</span>
      <span className="block">{shortTime(a.time)} · {a.role}</span>
      {!compact && a.phaseName}
      {conflict && <span className="block font-semibold">Conflict</span>}
    </button>
  );
}

function StaffTable({ people, dates, today, open }: { people: WeeklyPerson[]; dates: string[]; today: string; open: OpenSchedule }) {
  return (
    <table className="table-fixed w-full text-center text-[11px] 2xl:text-xs">
      <thead className="sticky top-0 z-10 bg-white text-teal-800 shadow-sm">
        <tr>
          <th scope="col" className="w-[20%] text-left px-4 py-3 font-semibold">Team member</th>
          {dates.map(date => (
            <th scope="col" key={date} className={'py-3 font-semibold ' + (date === today ? 'text-white bg-teal-700' : '')}>{dateLabel(date, 'EEE d')}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-ios-gray-200">
        {people.map(person => (
          <tr key={person.member.id} className="hover:bg-ios-gray-100/50">
            <th scope="row" className="px-4 py-3 text-left font-normal"><Workload person={person} /></th>
            {person.days.map(({ date, availability, availabilityText, temporary, shifts }) => (
              <td key={date} className="py-2 px-1 border-l border-ios-gray-200 space-y-1">
                <div className={'rounded py-1 break-words ' + availabilityColor(availability, temporary)}>
                  {temporary && <span className="block text-[10px] font-semibold">Temporary</span>}
                  {availabilityText}
                </div>
                {shifts.map(a => <Shift shift={a} open={open} compact key={a.projectId + '/' + a.id} />)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StaffCards({ people, today, open }: { people: WeeklyPerson[]; today: string; open: OpenSchedule }) {
  return (
    <div className="grid md:grid-cols-2 bg-ios-gray-200 gap-px">
      {people.map(person => (
        <article key={person.member.id} className="px-3 py-4 bg-white">
          <Workload person={person} />
          <div className="grid grid-cols-7 gap-1 mt-3 text-[10px] xs:text-[11px] text-center">
            {person.days.map(({ date, availability, temporary }) => (
              <div key={date} className={'rounded-md py-1.5 ' + availabilityColor(availability, temporary) + (date === today ? ' ring-1 ring-teal-600' : '')}>
                <div>{dateLabel(date, 'EEE')}</div>
                <div className="font-semibold">{availability === 'Full Day' ? 'All day' : availability === 'Unavailable' ? 'Off' : availability === 'Custom' ? 'Hours' : availability}</div>
              </div>
            ))}
          </div>
          <TemporaryHours days={person.days} />
          <div className="text-xs space-y-1">
            {person.days.flatMap(day => day.shifts).map(a => (
              <div key={a.projectId + '/' + a.id} className="pt-1"><Shift shift={a} open={open} /></div>
            ))}
          </div>
        </article>
      ))}
    </div>
  );
}

const filters = {
  'All team': () => true,
  'Unscheduled': (p: WeeklyPerson) => !p.hours,
  'Below minimum': (p: WeeklyPerson) => p.belowMin,
  'Over limit': (p: WeeklyPerson) => p.overMax,
  'Overtime': (p: WeeklyPerson) => p.overtime > 0,
  'Temporary': (p: WeeklyPerson) => p.days.some(day => day.temporary),
  'Time off': (p: WeeklyPerson) => p.days.some(day => day.availability === 'Time off'),
};

export function WeeklyStaffingPage() {
  const { state, dispatch, publishSchedule } = useApp();
  const today = toISODate(new Date());
  const [weekOf, setWeekOf] = useState(state.staffingDate || today);
  const [preview, setPreview] = useState(false);
  const [filter, setFilter] = useState<keyof typeof filters>('All team');
  const wide = useMediaQuery('(min-width: 1200px)');
  const week = useMemo(() => weeklyStaffing(state, weekOf, preview), [state, weekOf, preview]);
  const people = week.people.filter(filters[filter]);
  const showDrafts = preview && week.drafts.length > 0;
  const mode = 'min-h-[40px] px-3 text-[13px] font-semibold rounded-lg disabled:opacity-50';
  function open(projectId: string) {
    dispatch({ type: 'SET_ACTIVE_PROJECT', id: projectId });
    dispatch({ type: 'SET_ACTIVE_TAB', tab: 'schedule' });
  }
  return (
    <div className="h-full overflow-y-auto px-3 md:px-5 pb-5 pt-[calc(env(safe-area-inset-top)+12px)] md:pt-5 text-teal-900 space-y-3">
      <header className="flex flex-wrap gap-x-4 gap-y-2 items-center justify-between">
        <h1 className="text-2xl md:text-3xl font-semibold">Weekly staffing</h1>
        <div className="inline-flex bg-white border border-ios-gray-200 p-0.5 rounded-xl" role="group" aria-label="Schedule version">
          <button aria-pressed={!showDrafts} onClick={() => setPreview(false)}
            className={mode + (!showDrafts ? ' bg-teal-700 text-white' : ' hover:bg-teal-50')}>Published</button>
          <button aria-pressed={showDrafts} onClick={() => setPreview(true)} disabled={!week.drafts.length}
            className={mode + (showDrafts ? ' bg-teal-700 text-white' : ' hover:bg-teal-50')}>Draft preview ({week.drafts.length})</button>
        </div>
      </header>
      {showDrafts && (
        <div className="bg-indigo-50 text-indigo-900 text-xs border border-indigo-100 px-3 py-2 rounded-xl">
          <p>Preview includes your private drafts for active projects. Open a schedule to review and publish it.</p>
          <div className="flex flex-wrap gap-x-4">
            {week.drafts.map(p => (
              <button key={p.id} onClick={() => open(p.id)} className="py-2 min-h-[40px] font-semibold hover:underline text-left break-words min-w-0">
                {p.inputs.clientName || p.inputs.projectName || 'Untitled project'}{p.inputs.scheduleLocked && ' (locked)'} →
              </button>
            ))}
          </div>
          {week.reviewIds.length > 1 && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <button className="rounded-lg bg-indigo-700 text-white min-h-[40px] px-3 font-semibold hover:bg-indigo-800"
                onClick={async () => { if (await publishSchedule(week.reviewIds)) setPreview(false); }}>
                Review drafts together ({week.reviewIds.length})
              </button>
              <span>Includes all weeks for unlocked active projects.</span>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <WeekPicker dates={week.dates} select={setWeekOf} today={today} />
        <span className="text-xs text-ios-gray-600">
          {week.projectCount ? week.projectCount + ' active project' + (week.projectCount === 1 ? '' : 's') : 'No shifts on active projects'} this week
        </span>
      </div>
      <Summary week={week} />
      <IssueList issues={week.issues} open={open} />
      <section className="rounded-xl bg-white border border-ios-gray-200">
        <div className="px-3 md:px-4 py-2 flex flex-wrap gap-2 items-center justify-between border-b border-ios-gray-200">
          <div className="contents sm:block">
            <h2 className="font-semibold text-lg">Availability &amp; shifts</h2>
            <p className="order-last text-[11px] text-ios-gray-600">Availability and time off come from Team.</p>
          </div>
          <select aria-label="Filter team members" className="bg-white text-sm font-medium border border-ios-gray-300 min-h-[40px] rounded-lg px-2"
            value={filter} onChange={e => setFilter(e.target.value as keyof typeof filters)}>
            {Object.keys(filters).map(label => <option key={label}>{label}</option>)}
          </select>
        </div>
        {!people.length ? (
          <div className="py-10 px-3 text-center text-sm text-ios-gray-600">
            {week.people.length ? <><p>No one matches this filter.</p>
              <button className="min-h-[44px] text-teal-700 font-semibold" onClick={() => setFilter('All team')}>Show all team members</button></> :
              'No team members yet. An admin can add employees on the Team page.'}
          </div>
        ) : wide ? <StaffTable dates={week.dates} people={people} today={today} open={open} /> : <StaffCards people={people} today={today} open={open} />}
      </section>
    </div>
  );
}
