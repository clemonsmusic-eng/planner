import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { can, canOpenTab } from '../lib/access';
import { plannerSearchIndex, searchPlanner, type SearchHit } from '../lib/plannerSearch';
import { useApp } from '../store/AppContext';

const label = { active: 'Active', draft: 'Draft', archived: 'Archived', contact: 'Contact', community: 'Community' };
const badge = {
  active: 'bg-teal-50 text-teal-800', draft: 'bg-amber-50 text-amber-900', archived: 'bg-ios-gray-100 text-ios-gray-700',
  contact: 'bg-indigo-50 text-indigo-800', community: 'bg-sky-50 text-sky-800',
};

export function PlannerSearch() {
  const { state } = useApp();
  // A shared device can change roles without leaving Home. Discard the old
  // query, keyboard selection and search index when that happens.
  return <SearchBox key={state.access.level} />;
}

function SearchBox() {
  const { state, dispatch, canEditProject } = useApp();
  const level = state.access.level;
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState(0);
  const open = focused && !!query.trim();
  const index = useMemo(() => open ? plannerSearchIndex(state, canEditProject) : [], [open, state, canEditProject]);
  const hits = useMemo(() => searchPlanner(index, query), [index, query]);
  const selected = Math.min(selection, hits.length - 1);
  const placeholder = can(level, 'crm') ? 'Search projects and CRM' :
    level === 'team' ? 'Search active projects' : 'Search projects';
  useEffect(() => {
    if (open && selected >= 0) document.getElementById(listId + '-' + selected)?.scrollIntoView({ block: 'nearest' });
  }, [listId, open, selected, query]);

  function choose(hit: SearchHit) {
    if (hit.kind === 'contact' || hit.kind === 'community') {
      if (!can(level, 'crm') || !state.crmContacts.some(c => c.id === hit.id)) return;
      dispatch({ type: 'SET_ACTIVE_TAB', tab: 'crm', crmContactId: hit.id });
      return;
    }
    const project = state.projects.find(p => p.id === hit.id);
    if (!project || (level === 'pm' && !canEditProject(project))) return;
    const active = (project.inputs.status ?? 'active') === 'active';
    if (!active && !canOpenTab(level, 'inputs')) return;
    dispatch({ type: 'SET_ACTIVE_PROJECT', id: project.id });
    dispatch({ type: 'SET_ACTIVE_TAB', tab: active ? 'plan' : 'inputs' });
  }

  return (
    <div role="search" className="relative text-teal-950"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <div className="flex items-center rounded-xl px-3 gap-2 min-h-[46px] border border-ios-gray-200 bg-white shadow-sm focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-100">
        <svg className="size-5 text-teal-700 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="10" cy="10" r="7"/><path strokeLinecap="round" d="m15.5 15.5 6 6" />
        </svg>
        <input ref={input} role="combobox" aria-label={placeholder} placeholder={placeholder}
          aria-expanded={open} aria-controls={open ? listId : undefined} aria-autocomplete="list"
          aria-activedescendant={selected >= 0 ? listId + '-' + selected : undefined}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search"
          className="min-w-0 flex-1 text-base lg:text-sm outline-none bg-transparent min-h-[44px] placeholder:text-ios-gray-600"
          value={query} onChange={e => { setQuery(e.target.value); setSelection(0); setFocused(true); }}
          onFocus={() => setFocused(true)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              setQuery('');
              setSelection(0);
              input.current?.blur();
            } else if (hits.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              setSelection((selected + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
            } else if (event.key === 'Enter' && selected >= 0) {
              event.preventDefault();
              choose(hits[selected]);
            }
          }} />
        {query && <button type="button" aria-label="Clear search" className="size-11 -mr-2 text-xl text-ios-gray-600"
          onClick={() => { setQuery(''); setSelection(0); input.current?.focus(); }}>×</button>}
      </div>
      {open && <div className="absolute z-20 inset-x-0 top-full mt-1 rounded-xl overflow-hidden border border-ios-gray-200 bg-white shadow-lg">
        <p role="status" className="py-2 px-3 text-xs text-ios-gray-600">
          {hits.length ? hits.length + (hits.length === 1 ? ' result' : ' results') : 'No matches. Try a different name or community.'}
        </p>
        <ul id={listId} role="listbox" aria-label="Search results"
          className="max-h-[min(50dvh,24rem)] overflow-auto overscroll-contain divide-y divide-ios-gray-100">
          {hits.map((hit, i) => (
            <li key={hit.kind + ':' + hit.id} id={listId + '-' + i} role="option" aria-selected={i === selected}
              className={'flex items-center gap-2 px-3 py-2 min-h-[50px] cursor-pointer ' +
                (i === selected ? 'bg-teal-50' : 'hover:bg-ios-gray-100')}
              onMouseDown={e => e.preventDefault()} onClick={() => choose(hit)}>
              <div className="min-w-0 flex-1 break-words">
                <p className="text-sm font-semibold">{hit.title}</p>
                {hit.detail && <p className="text-xs text-ios-gray-600 mt-0.5">{hit.detail}</p>}
                {hit.blocked && <p className="text-xs font-semibold text-red-800">Do not contact</p>}
              </div>
              <span className={'shrink-0 rounded-md text-[11px] font-semibold px-2 py-1 ' + badge[hit.kind]}>{label[hit.kind]}</span>
            </li>
          ))}
        </ul>
      </div>}
    </div>
  );
}
