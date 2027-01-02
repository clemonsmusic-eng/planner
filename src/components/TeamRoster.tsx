import { useLayoutEffect, useRef, useState } from 'react';
import { SPECIALIST_PHASES } from '../lib/data';
import { availabilityForDate, availabilityLabel } from '../lib/availability';
import { useLocalDay } from '../lib/useLocalDay';
import { GRIP_PATH, useReorder } from '../lib/useReorder';
import type { TeamMember } from '../types';
import { MemberAvailability } from './MemberAvailability';
import { MemberRoles } from './MemberRoles';

const sections = ['Availability', 'Roles', 'Details'] as const;
type Selection = { id: string; section: typeof sections[number] };
type EditorProps = { member: TeamMember; onChange: (updated: TeamMember) => void; remove: () => void };
const input = 'block mt-1 w-full min-w-0 min-h-11 rounded-lg border border-ios-gray-300 bg-white px-3 text-base font-normal';

function MemberDetails({ member, onChange, remove }: EditorProps) {
  return (
    <div className="space-y-4 max-w-2xl">
      <label className="block font-semibold text-sm">Name
        <input aria-label="Team member name" value={member.name} className={input}
          onChange={e => onChange({ ...member, name: e.target.value })} />
      </label>
      <fieldset>
        <legend className="font-semibold text-sm">Weekly hours</legend>
        <div className="grid grid-cols-2 gap-3 mt-2">
          {(['minHoursPerWeek','maxHoursPerWeek'] as const).map((key, i) => (
            <label key={key} className="text-sm min-w-0">{i ? 'Maximum' : 'Minimum'}
              <input type="number" min={0} inputMode="numeric" className={input}
                aria-label={member.name + (i ? ' maximum' : ' minimum') + ' weekly hours'}
                value={member[key] ?? 0} onChange={e => onChange({ ...member, [key]: Math.max(0, parseInt(e.target.value,10) || 0) })} />
            </label>
          ))}
        </div>
        <p className="text-xs text-ios-gray-600 mt-2">Use 0 for no minimum or maximum.</p>
      </fieldset>
      <label className="flex items-center gap-3 min-h-11 cursor-pointer">
        <input type="checkbox" className="size-5 accent-teal-700" checked={member.isPriority}
          aria-label={member.name + ' priority scheduling'} onChange={e => onChange({ ...member, isPriority: e.target.checked })} />
        <span className="text-sm">
          <span className="block font-semibold">Priority scheduling</span>
          <span className="block text-ios-gray-600">Give this person preference for eligible shifts.</span>
        </span>
      </label>
      <div className="border-t border-ios-gray-200 pt-2">
        <button type="button" onClick={remove} className="text-red-700 text-sm font-semibold min-h-11">Remove from team</button>
      </div>
    </div>
  );
}

function Summary({ member, today }: { member: TeamMember; today: string }) {
  const availability = availabilityForDate(member, today);
  const roles = new Set(Object.values(member.phaseRoles).flatMap(r => Array.isArray(r) ? r : []));
  const { minHoursPerWeek: min, maxHoursPerWeek: max } = member;
  const limit = min && max ? min + '–' + max + ' hrs' : min ? min + '+ hrs' : max ? 'Up to ' + max + ' hrs' : 'No limit';
  const hours = availability.slot === 'AM' ? 'Morning' : availability.slot === 'PM' ? 'Afternoon' : availabilityLabel(availability);
  return (
    <>
      <span className="flex-1 min-w-0">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="font-semibold [overflow-wrap:anywhere]">{member.name || 'Unnamed member'}</span>
          {member.isPriority && <span className="text-[11px] font-semibold text-teal-800 rounded bg-teal-100 px-1.5 py-0.5">Priority</span>}
        </span>
        <span className="block text-xs text-ios-gray-600 mt-1">{[...roles].join(', ') || 'No roles assigned'}</span>
      </span>
      <span className="hidden md:block w-32 text-sm">{limit}</span>
      <span className="text-right md:text-left text-xs sm:text-sm w-[104px] sm:w-40 shrink-0">
        <span className={availability.slot === 'Time off' ? 'text-amber-800' : availability.slot === 'Unavailable' ? 'text-ios-gray-600' : 'text-teal-800 font-medium'}>{hours}</span>
        {availability.override && <span className="block text-xs text-blue-800">Temporary</span>}
      </span>
    </>
  );
}

type RosterProps = { members: TeamMember[]; onChange: (next: TeamMember[]) => void };

function ReorderRoster({members, onChange}: RosterProps) {
  const reorder = useReorder(members, onChange, 'team-members');
  function move(index: number, offset: number) {
    const next = [...members];
    const [member] = next.splice(index, 1);
    next.splice(index + offset, 0, member);
    onChange(next);
  }

  return <>
    <p className="text-sm px-4 py-3 text-ios-gray-600">Drag a name or use the arrows. The scheduler can use roster order to break ties.</p>
    <ul className="divide-y divide-ios-gray-200">
      {members.map((member, i) => (
        <li key={member.id} {...reorder.rowProps(i)}
          className={'flex items-center px-2 py-1 border-t border-ios-gray-100 ' + (reorder.dragIndex === i ? 'bg-teal-50' : '')}>
          <span className="min-w-0 flex-1 py-3 flex items-center gap-2 font-semibold select-none" {...reorder.handleProps(i)}>
            <svg aria-hidden="true" className="size-5 shrink-0 text-ios-gray-500" fill="currentColor" viewBox="0 0 20 20"><path d={GRIP_PATH} /></svg>
            <span className="break-words min-w-0">{member.name}</span>
          </span>
          {[-1,1].map(offset => (
            <button type="button" key={offset} disabled={!members[i + offset]} onClick={() => move(i, offset)}
              aria-label={'Move ' + member.name + (offset < 0 ? ' up' : ' down')}
              className="size-11 flex items-center justify-center text-teal-800 disabled:opacity-25">
              <svg aria-hidden="true" className={'size-5 ' + (offset < 0 ? 'rotate-180' : '')} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M10 3v14m-6-6 6 6 6-6" />
              </svg>
            </button>
          ))}
        </li>
      ))}
    </ul>
  </>;
}

export function TeamRoster({ members, onChange }: RosterProps) {
  const [selected, select] = useState<Selection>();
  const [search, setSearch] = useState('');
  const [ordering, setOrdering] = useState(false);
  const activeRow = useRef<HTMLLIElement>(null);
  const newId = useRef<string>();
  const today = useLocalDay();
  const query = search.trim().toLowerCase();
  const visible = members.filter(m => m.name.toLowerCase().includes(query) || selected?.id === m.id);

  useLayoutEffect(() => {
    const row = activeRow.current;
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    if (newId.current === selected?.id) {
      row.querySelector<HTMLInputElement>('input[aria-label="Team member name"]')?.select();
      newId.current = undefined;
    }
  }, [selected?.id]);

  function add() {
    const member: TeamMember = {
      id: crypto.randomUUID(), name: 'New Member', phaseRoles: { ...SPECIALIST_PHASES },
      availability: { Mon: 'Full Day', Tue: 'Full Day', Wed: 'Full Day', Thu: 'Full Day', Fri: 'Full Day', Sat: 'Unavailable', Sun: 'Unavailable' },
      minHoursPerWeek: 0, maxHoursPerWeek: 0, isPriority: false,
    };
    newId.current = member.id;
    setSearch('');
    select({id:member.id, section:'Details'});
    onChange([...members, member]);
  }

  function remove(member: TeamMember) {
    if (!confirm(`Remove ${member.name} from the team? Review any shifts already assigned to them.`)) return;
    select(undefined);
    onChange(members.filter(m => m.id !== member.id));
  }

  function update(member: TeamMember) {
    onChange(members.map(m => m.id === member.id ? member : m));
  }

  return (
    <section aria-label="Team members" className="bg-white rounded-2xl shadow-sm border border-ios-gray-200">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 p-3 sm:px-4">
        <h2 className="font-bold text-base sm:text-lg flex-1 whitespace-nowrap">Roster <span className="font-medium text-sm text-ios-gray-600">{members.length}</span></h2>
        {!ordering && members.length > 1 && (
          <input type="search" aria-label="Search team members" placeholder="Search by name" value={search}
            onChange={e => { setSearch(e.target.value); select(undefined); }}
            className="order-last sm:order-none w-full sm:w-48 lg:w-56 bg-white min-h-11 rounded-xl px-3 text-base sm:text-sm border border-ios-gray-300" />
        )}
        {(members.length > 1 || ordering) && (
          <button type="button" aria-pressed={ordering}
            onClick={() => { setSearch(''); select(undefined); setOrdering(!ordering); }}
            className="min-h-11 px-1 text-sm font-semibold text-teal-800">{ordering ? 'Done' : 'Reorder'}</button>
        )}
        {!ordering && <button type="button" onClick={add} className="min-h-11 px-2 sm:px-3 font-semibold text-sm rounded-xl bg-teal-700 text-white hover:bg-teal-800">
          Add member
        </button>}
      </div>
      {ordering ? <ReorderRoster members={members} onChange={onChange} /> : !visible.length ? (
        <div className="text-center py-8 px-4 text-sm text-ios-gray-600">
          {members.length ? <>No matching names. <button type="button" onClick={() => setSearch('')} className="font-semibold text-teal-700 underline min-h-11">Clear search</button></>
            : 'Add your first team member to set hours, availability and roles.'}
        </div>
      ) : <>
        <div aria-hidden="true" className="flex items-center gap-2 md:gap-3 bg-ios-gray-50 text-xs font-semibold text-ios-gray-600 px-3 sm:px-4 py-2 border-t border-ios-gray-200">
          <span className="flex-1">Name &amp; roles</span><span className="hidden md:block w-32">Weekly hours</span>
          <span className="w-[104px] sm:w-40 text-right md:text-left"><span className="hidden md:inline">Availability today</span><span className="md:hidden">Today</span></span><span className="w-4" />
        </div>
        <ul>
          {visible.map(member => {
            const open = selected?.id === member.id;
            return (
              <li key={member.id} ref={open ? activeRow : undefined} className="border-t border-ios-gray-200 last:rounded-b-2xl overflow-hidden">
                <button type="button" aria-label={member.name || 'Unnamed member'} aria-expanded={open}
                  onClick={() => select(open ? undefined : {id:member.id, section:'Availability'})}
                  className={'w-full flex items-center gap-2 md:gap-3 text-left px-3 sm:px-4 py-3 hover:bg-teal-50 ' + (open ? 'bg-teal-50' : '')}>
                  <Summary member={member} today={today} />
                  <svg aria-hidden="true" className={'size-4 shrink-0 text-teal-700 ' + (open ? 'rotate-180' : '')} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M5 8l5 5 5-5" />
                  </svg>
                </button>
                {open && <div className="px-3 sm:px-4 pb-5 pt-3 bg-ios-gray-50 space-y-4">
                  <div role="group" aria-label="Member sections" className="flex rounded-xl p-1 bg-ios-gray-200 max-w-md">
                    {sections.map(section => (
                      <button key={section} type="button" aria-pressed={selected.section === section}
                        className={'flex-1 min-h-11 text-sm font-semibold px-1.5 rounded-lg ' + (selected.section === section ? 'bg-white shadow-sm text-teal-900' : 'text-ios-gray-600')}
                        onClick={() => select({ id:member.id, section })}>{section}</button>
                    ))}
                  </div>
                  <div hidden={selected.section !== 'Availability'}><MemberAvailability member={member} onChange={update} /></div>
                  <div hidden={selected.section !== 'Roles'}><MemberRoles member={member} onChange={update} /></div>
                  {selected.section === 'Details' && <MemberDetails member={member} onChange={update} remove={() => remove(member)} />}
                </div>}
              </li>
            );
          })}
        </ul>
      </>}
    </section>
  );
}
