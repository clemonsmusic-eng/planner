import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store/AppContext';
import { supabase } from '../lib/supabase';
import {
  completedMoves, matchesMove, moveDateLabel, sortMoves,
  type CompletedClient, type CompletedMove, type DirectorySort,
} from '../lib/completedProjects';

const columns = 'md:grid md:grid-cols-[1.25fr_1.35fr_1fr_1.2fr_2.5rem] md:gap-x-3 md:items-center';
const heading = 'text-[11px] uppercase tracking-wider font-semibold text-teal-800';
const sorts: [DirectorySort, string][] = [['name', 'Last name'], ['community', 'Community'], ['date', 'Move date']];

export function CompletedProjectsPage() {
  const { state } = useApp();
  const [history, setHistory] = useState<CompletedClient[]>([]);
  const [status, setStatus] = useState(supabase ? 'loading' : 'ready');
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const [sort, setSort] = useState<DirectorySort>('date');
  const [descending, setDescending] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  // Keep private client history in memory for this visit only.
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    setStatus('loading');
    supabase.from('completed_clients')
      .select('id, project_id, crm_id, first_name, last_name, nickname, community, room, move_date, month_day, move_type, contacts, pets, notes')
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (!error) setHistory(data);
        setStatus(error ? 'error' : 'ready');
      });
    return () => controller.abort();
  }, [attempt]);

  const moves = useMemo(() => completedMoves(history, state.projects, state.crmContacts),
    [history, state.projects, state.crmContacts]);
  const locations = [...new Set(moves.map((m) => m.community || m.location).filter(Boolean))].sort();
  const results = sortMoves(moves.filter((m) =>
    (!location || (m.community || m.location) === location) && matchesMove(m, query)
  ), sort, descending);

  function changeSort(field: DirectorySort) {
    setDescending(sort === field ? !descending : field === 'date');
    setSort(field);
  }

  return (
    <div className="h-full flex flex-col">
      <header className="shrink-0 bg-white border-b border-ios-gray-200 px-4 md:px-6 pb-3 md:pb-5"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h1 className="text-2xl md:text-3xl font-semibold text-teal-900">Completed Projects</h1>
          <span className="shrink-0 text-sm text-teal-700 font-semibold tabular-nums" aria-live="polite">
            {results.length === moves.length ? moves.length + ' total' : results.length + ' of ' + moves.length}
          </span>
        </div>
        <div className="flex flex-col md:flex-row gap-2">
          <label className="relative flex-1">
            <svg className="absolute left-3 top-3 w-5 h-5 text-ios-gray-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="10" cy="10" r="6.5" /><path d="m15 15 6 6" />
            </svg>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
              placeholder="Search clients, relatives, rooms…" aria-label="Search completed projects" autoComplete="off"
              className="w-full min-h-[44px] rounded-xl border border-ios-gray-300 pl-10 pr-3 bg-white text-base md:text-sm focus:outline-teal-600" />
          </label>
          <select aria-label="Filter by community or location" value={location} onChange={(event) => setLocation(event.target.value)}
            className="w-full md:w-[38%] min-h-[44px] rounded-xl border border-ios-gray-300 bg-white px-3 focus:outline-teal-600">
            <option value="">All communities & locations</option>
            {locations.map((place) => <option key={place}>{place}</option>)}
          </select>
        </div>
        <div className="md:hidden mt-3 flex rounded-xl bg-ios-gray-100 p-1" role="group" aria-label="Sort by">
          {sorts.map(([field, label]) => (
            <button key={field} aria-pressed={sort === field} onClick={() => changeSort(field)}
              className={'min-h-[36px] flex-1 text-xs font-semibold rounded-lg ' + (sort === field ? 'bg-white shadow-sm text-teal-700' : 'text-ios-gray-600')}>
              {label}{sort === field && (descending ? ' ↓' : ' ↑')}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 md:px-5 pb-6">
        {status === 'loading' && <p role="status" className="pt-4 text-center text-sm">Loading client history…</p>}
        {status === 'error' && (
          <div role="alert" className="mt-4 p-3 bg-amber-50 text-amber-900 rounded-xl text-sm">
            Client history is unavailable. Only archived planner projects are shown.
            <button className="ml-2 font-semibold underline" onClick={() => setAttempt(attempt + 1)}>Retry</button>
          </div>
        )}
        <div className={'hidden sticky top-0 z-10 bg-ios-gray-100 px-4 pt-2 ' + columns}>
          {sorts.map(([field, label]) => (
            <button key={field} onClick={() => changeSort(field)} aria-pressed={field === sort}
              className={'min-h-[44px] text-left hover:underline ' + heading}>
              {field === 'community' ? 'Community / Room' : label}
              <span className={sort === field ? 'text-teal-700' : 'text-ios-gray-500'}>
                {sort !== field ? ' ↕' : descending ? ' ↓' : ' ↑'}
              </span>
            </button>
          ))}
          <span className={heading}>Family & contacts</span>
        </div>
        {results.length === 0 && status !== 'loading' && (
          <div className="text-center py-10 text-sm">
            {query || location ? (
              <>
                <p>No completed projects match these filters.</p>
                <button className="font-semibold text-teal-700 underline mt-3" onClick={() => { setLocation(''); setQuery(''); }}>
                  Clear filters
                </button>
              </>
            ) : <p>Projects appear here when you mark them completed in Input.</p>}
          </div>
        )}
        <ul className="pt-3 md:pt-0 space-y-3 md:space-y-0 md:divide-y md:divide-ios-gray-200 md:bg-white md:rounded-2xl md:shadow-sm">
          {results.map((move) => (
            <MoveRow key={move.id} move={move} open={expanded === move.id}
              toggle={() => setExpanded(expanded === move.id ? null : move.id)} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function MoveRow({ move, open, toggle }: { move: CompletedMove; open: boolean; toggle: () => void }) {
  const { dispatch } = useApp();
  const place = move.community || move.location;
  const poa = move.contacts.find((c) => c.poa);
  const primary = poa || move.contacts[0];
  const additional = move.contacts.length - 1;
  const detailsId = 'details-' + move.id;
  return (
    <li className="rounded-2xl bg-white shadow-sm md:shadow-none md:rounded-none md:first:rounded-t-2xl md:last:rounded-b-2xl overflow-hidden">
      <div className={'relative p-4 md:py-3 text-sm break-words ' + columns + (open ? ' bg-teal-50' : '')}>
        <button className="text-left min-w-0 max-md:pr-10 min-h-[36px] hover:underline" aria-expanded={open} aria-controls={detailsId} onClick={toggle}>
          <span className="font-semibold text-base md:text-sm block">{move.name}</span>
          {move.nickname && <span className="block text-xs text-ios-gray-600">“{move.nickname}”</span>}
        </button>
        <div className="min-w-0 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-2">
          {move.crmId ? (
            <button className="text-left text-teal-700 font-medium underline decoration-teal-200 hover:decoration-teal-700 underline-offset-2 min-h-[32px]"
              aria-label={'Open ' + place + ' in CRM'}
              onClick={() => dispatch({ type: 'SET_ACTIVE_TAB', tab: 'crm', crmCommunityId: move.crmId })}>
              {place}{' '}
              <svg viewBox="0 0 16 16" className="inline-block w-3 h-3 align-baseline" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 13 13 3M4 3h9v9" />
              </svg>
            </button>
          ) : <span>{place || '—'}</span>}
          {move.room && <span className="block text-xs text-ios-gray-600">Room {move.room}</span>}
        </div>
        <div className="min-w-0 max-md:mt-2 max-md:flex max-md:items-baseline max-md:flex-wrap max-md:gap-x-2">
          <span className="block font-medium tabular-nums">{moveDateLabel(move)}</span>
          {move.monthDay && <span className="block text-xs text-ios-gray-600">Year unknown</span>}
          {move.moveType && <span className="block text-xs text-ios-gray-600">{move.moveType}</span>}
        </div>
        <div className="min-w-0">
          {primary ? (
            <button className="text-left min-w-0 max-md:mt-2 min-h-[36px] hover:underline" aria-expanded={open} aria-controls={detailsId} onClick={toggle}>
              {poa && <PoaBadge />} {primary.name}
              {additional > 0 && <span className="text-xs font-semibold text-teal-700"> +{additional}</span>}
              {primary.relationship && <span className="block text-xs text-ios-gray-600">{primary.relationship}</span>}
            </button>
          ) : !move.pets && <span className="hidden md:block text-ios-gray-500">—</span>}
          {move.pets && <p className="mt-1 text-xs text-ios-gray-600">Pets · {move.pets}</p>}
        </div>
        <button aria-label={(open ? 'Hide details for ' : 'Show details for ') + move.name}
          aria-controls={detailsId} aria-expanded={open} onClick={toggle}
          className="max-md:absolute max-md:right-2 max-md:top-3 w-10 h-10 rounded-full flex items-center justify-center hover:bg-teal-100 text-teal-700">
          <svg viewBox="0 0 20 20" className={'w-5 h-5 ' + (open ? 'rotate-180' : '')} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="m5 8 5 5 5-5" />
          </svg>
        </button>
      </div>
      {open && <MoveDetails move={move} id={detailsId} />}
    </li>
  );
}

function PoaBadge() {
  return <abbr title="Power of attorney" className="inline-block no-underline text-[10px] tracking-wider font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">POA</abbr>;
}

function MoveDetails({ move, id }: { move: CompletedMove; id: string }) {
  const { dispatch } = useApp();
  return (
    <div id={id} className="p-4 border-t border-teal-100 text-sm grid gap-5 md:grid-cols-2 break-words">
      <section>
        <h3 className={heading}>Family & contacts</h3>
        {!move.contacts.length && <p className="mt-1 text-ios-gray-600">No contacts listed</p>}
        <ul className="divide-y divide-ios-gray-200">
          {move.contacts.map((person, index) => (
            <li key={index} className="flex flex-wrap items-center gap-x-2 py-2">
              <span className="font-semibold">{person.name}</span>
              {person.poa && <PoaBadge />}
              <span className="ml-auto text-xs text-ios-gray-600">{person.relationship || person.pair}</span>
            </li>
          ))}
        </ul>
        {move.contacts.some((p) => p.poa) && <p className="mt-1 text-xs text-ios-gray-600">POA · Power of attorney</p>}
      </section>
      <div className="space-y-3">
        {move.location && move.community && move.location !== move.community && (
          <div><h3 className={heading}>Listed location</h3>{move.location}</div>
        )}
        <div><h3 className={heading}>Pets</h3>{move.pets || '—'}</div>
        <div><h3 className={heading}>Notes</h3><p className="whitespace-pre-wrap">{move.notes || '—'}</p></div>
        {move.projectId && (
          <button className="text-left text-sm text-teal-700 font-semibold underline underline-offset-2 min-h-[40px]"
            onClick={() => {
              dispatch({ type: 'SET_ACTIVE_PROJECT', id: move.projectId! });
              dispatch({ type: 'SET_ACTIVE_TAB', tab: 'inputs' });
            }}>
            Open project · {move.projectName || move.clientName || move.name}
          </button>
        )}
      </div>
    </div>
  );
}
