import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import { communityAddress, communityRoster } from '../lib/contacts';
import { cleanView, columns, directoryRows, linkedCounts, views, type Column, type View } from '../lib/crmDirectory';
import { CrmImportSheet } from '../components/CrmImportSheet';
import { CrmExportSheet } from '../components/CrmExportSheet';
import { CrmContactEditor } from '../components/CrmContactEditor';
import { ColumnPicker, CrmList, Direction, loadColumns } from '../components/CrmList';
import type { CrmContact } from '../types';

const actionStyle = 'flex items-center justify-center gap-1.5 text-[13px] sm:text-sm font-semibold rounded-lg min-h-[42px] px-2 sm:px-3 hover:bg-teal-50 text-teal-800 disabled:opacity-40';
const selectStyle = 'min-w-0 rounded-lg border border-ios-gray-300 bg-white px-2 min-h-[42px] text-sm font-medium focus:ring-2 focus:ring-teal-200';
const viewKeys = Object.keys(views) as View[];

function TransferIcon({ down = false }) {
  return (
    <svg className="hidden sm:block size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 2v11M5 7l5-5 5 5" transform={down ? 'rotate(180 10 7.5)' : undefined} />
      <path d="M2 13v3a2 2 0 002 2h12a2 2 0 002-2v-3" />
    </svg>
  );
}

export function CrmPage() {
  const { state, dispatch } = useApp();
  const { crmCommunityId, crmContacts } = state;
  const community = crmContacts.find((c) => c.id === crmCommunityId);
  const heading = community?.company || community?.name || '';
  const [options, setOptions] = useState(cleanView);
  const [visible, setVisible] = useState(loadColumns);
  const [transfer, setTransfer] = useState<'import' | 'export' | null>(null);
  const [editor, setEditor] = useState<CrmContact | 'new' | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const scope = useMemo(() => {
    if (!crmCommunityId) return crmContacts;
    if (!community) return [];
    return [community, ...communityRoster(crmContacts, heading).filter((row) => row.id !== crmCommunityId)];
  }, [crmContacts, crmCommunityId, community, heading]);
  const counts = useMemo(() => linkedCounts(state.projects), [state.projects]);
  const types = useMemo(() => Array.from(new Set(scope.map((c) => c.contactType?.trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b)), [scope]);
  const settingsTypes = state.lists.find((l) => l.id === 'crm-contact-type')?.items ?? [];
  const filtered = !!options.query.trim() || options.view !== 'all' || !!options.type;
  const contacts = useMemo(() => directoryRows(scope, counts, options), [scope, counts, options]);

  useEffect(() => {
    setSavedId(null);
    if (list.current) list.current.scrollTop = 0;
  }, [options]);
  useEffect(() => {
    if (!savedId) return;
    const timer = window.setTimeout(() => setSavedId(null), 4500);
    return () => window.clearTimeout(timer);
  }, [savedId]);

  function sort(key: Column) {
    setOptions({ ...options, sort: key, descending: key === options.sort && !options.descending });
  }
  function changeView(view: View) {
    setOptions({ ...options, view, type: '' });
  }
  function clear() {
    setOptions({ ...cleanView, sort: options.sort, descending: options.descending });
  }

  return (
    <div className="h-full flex flex-col text-teal-900 bg-white md:bg-transparent md:px-5 md:pb-5">
      <header className="pt-[calc(env(safe-area-inset-top)+10px)] px-3 pb-2 md:py-5 md:px-0">
        {crmCommunityId && (
          <div className="flex flex-wrap gap-2 justify-between text-teal-700 text-sm font-semibold">
            <button className="min-h-[40px]" onClick={() => dispatch({ type: 'SET_ACTIVE_TAB', tab: 'completed' })}>← Completed Projects</button>
            <button className="min-h-[40px]" onClick={() => dispatch({ type: 'SET_ACTIVE_TAB', tab: 'crm' })}>All CRM</button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl md:text-3xl font-semibold break-words min-w-0">{crmCommunityId ? heading || 'Community' : 'CRM'}</h1>
          <div className="flex flex-wrap items-center gap-1 md:gap-2">
            {!crmCommunityId && (
              <button onClick={(e) => { e.currentTarget.focus(); setTransfer('import'); }} className={actionStyle}>
                <TransferIcon />Import
              </button>
            )}
            <button onClick={(e) => { e.currentTarget.focus(); setTransfer('export'); }} disabled={!scope.length} className={actionStyle}>
              <TransferIcon down />Export
            </button>
            <button onClick={(e) => { e.currentTarget.focus(); setEditor('new'); }} aria-label="Add contact"
              disabled={!!crmCommunityId && !community}
              className="flex items-center justify-center gap-1.5 rounded-lg min-h-[42px] px-3 md:px-4 font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-40">
              <svg className="size-4" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M1 8h14M8 1v14" /></svg>
              <span>Add<span className="hidden sm:inline"> contact</span></span>
            </button>
          </div>
        </div>
        {community && <p className="mt-1 break-words text-sm text-ios-gray-600">{communityAddress(scope, heading)}</p>}
      </header>

      <section className="flex min-h-0 flex-1 flex-col bg-white md:rounded-xl md:border md:border-ios-gray-200" aria-label="Contact directory">
        <div className="hidden md:flex flex-wrap items-center gap-x-6 border-b border-ios-gray-200 px-4" role="group" aria-label="Filter views">
          {viewKeys.map((view) => (
            <button key={view} aria-pressed={options.view === view}
              onClick={() => changeView(view)}
              className={'py-3.5 text-sm border-b-2 ' + (options.view === view ? 'border-teal-600 font-semibold text-teal-700' : 'border-transparent font-medium text-ios-gray-600 hover:text-teal-800')}>
              {views[view]}
            </button>
          ))}
        </div>
        <div className="px-3 md:px-4 md:pt-3 pb-2 md:pb-3 border-b border-ios-gray-200">
          <div className="grid grid-cols-2 gap-2 md:flex md:items-center md:gap-3">
            <label className="col-span-2 flex flex-1 items-center gap-2 min-w-0 rounded-lg border border-ios-gray-300 px-3 focus-within:ring-2 focus-within:ring-teal-200">
              <svg className="size-5 text-ios-gray-600 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="10" cy="10" r="7" /><path d="m15.5 15.5 6 6" />
              </svg>
              <input type="search" aria-label="Search contacts" value={options.query} onChange={(e) => setOptions({ ...options, query: e.target.value })}
                className="min-w-0 flex-1 min-h-[40px] text-base md:text-sm outline-none placeholder:text-sm placeholder:text-ios-gray-600" placeholder="Search name, phone, address…" />
            </label>
            <select aria-label="Filter view" className={selectStyle + ' md:hidden'} value={options.view} onChange={(e) => changeView(e.target.value as View)}>
              {viewKeys.map((view) => <option key={view} value={view}>{views[view]}</option>)}
            </select>
            <select aria-label="Filter by type" value={options.type} className={selectStyle + ' md:w-44'} onChange={(e) => setOptions({ ...options, type: e.target.value })}>
              <option value="">All types</option>
              {options.type && !types.includes(options.type) && <option>{options.type}</option>}
              {types.map((type) => <option key={type}>{type}</option>)}
            </select>
            <ColumnPicker visible={visible} onChange={(keys) => {
              setVisible(keys);
              if (!keys.includes(options.sort)) sort('company');
            }} />
          </div>
          <div className="flex flex-wrap gap-x-2 mt-2 md:mt-3 items-center text-xs text-ios-gray-600">
            <span role="status">{contacts.length} of {scope.length} contact{scope.length === 1 ? '' : 's'}</span>
            {filtered && <button className="text-teal-700 font-semibold hover:underline md:text-[13px]" onClick={clear}>Clear filters</button>}
            {options.view === 'missing' && <span className="w-full md:w-auto mt-1 md:mt-0">Missing an email or a phone number</span>}
            <div className="flex items-center ml-auto md:hidden text-teal-800">
              <span className="hidden xs:inline mr-1 text-ios-gray-600">Sort by</span>
              <select aria-label="Sort by" className="bg-white text-[13px] font-semibold min-h-[36px] max-w-32" value={options.sort}
                onChange={(e) => sort(e.target.value as Column)}>
                {columns.map((col) => <option key={col.key} value={col.key}>{col.label}</option>)}
              </select>
              <button className="flex items-center justify-center min-h-[36px] w-9" aria-label={options.descending ? 'Sort ascending' : 'Sort descending'} onClick={() => sort(options.sort)}>
                <Direction descending={options.descending} />
              </button>
            </div>
          </div>
        </div>
        {savedId && !contacts.some((c) => c.id === savedId) && (
          <p aria-live="polite" className="bg-teal-50 py-2 px-4 text-sm text-teal-800">
            Contact saved. Your current filters hide it.
          </p>
        )}
        <div className="flex-1 overflow-auto min-h-0 md:rounded-b-xl" ref={list}>
          {!!contacts.length ? (
            <CrmList contacts={contacts} counts={counts} visible={visible} options={options} onSort={sort} onEdit={setEditor} />
          ) : (
            <div className="text-center py-12 px-5">
              <h2 className="text-lg font-semibold">
                {crmCommunityId && !community ? 'This community is no longer in the CRM.' : filtered ? 'No matching contacts' : 'No contacts yet'}
              </h2>
              {filtered && <button onClick={clear} className="text-teal-700 text-sm min-h-[44px] font-medium">Show all contacts</button>}
            </div>
          )}
        </div>
      </section>
      {editor && <CrmContactEditor original={editor === 'new' ? null : editor}
        initialType={options.type || (options.view === 'community' ? 'Community' : '')}
        types={settingsTypes} company={heading} onSaved={setSavedId} onClose={() => setEditor(null)} />}
      {transfer === 'import' && <CrmImportSheet onClose={() => setTransfer(null)} />}
      {transfer === 'export' && <CrmExportSheet all={crmContacts} filtered={contacts} searching={filtered || !!crmCommunityId} onClose={() => setTransfer(null)} />}
    </div>
  );
}
