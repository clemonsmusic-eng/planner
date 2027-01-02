import { useRef, useState } from 'react';
import { columns, views, type Column, type DirectoryOptions } from '../lib/crmDirectory';
import { useAuth } from '../store/AuthContext';

interface SavedView {
  name: string;
  options: DirectoryOptions;
  visible: Column[];
}

function load(key: string): SavedView[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    return saved.filter((row: SavedView) => typeof row?.name === 'string' && typeof row.options?.query === 'string'
      && row.options.view in views && columns.some(c => c.key === row.options.sort)
      && Array.isArray(row.visible) && row.visible.includes('company'));
  } catch { return []; }
}

export function CrmSavedViews({ options, visible, apply }: {
  options: DirectoryOptions; visible: Column[]; apply: (options: DirectoryOptions, visible: Column[]) => void;
}) {
  const { session } = useAuth();
  const key = 'st-planner-crm-views-v1:' + (session?.user.id ?? 'local');
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState(() => load(key));
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  function update(rows: SavedView[]) {
    try {
      localStorage.setItem(key, JSON.stringify(rows));
      setSaved(rows);
      setName('');
      setError('');
    } catch { setError('This browser could not save the view. Check storage permissions or available space.'); }
  }
  return (
    <>
      <button aria-label="Saved views" title="Saved views"
        className="rounded-lg border border-ios-gray-300 min-h-[42px] min-w-[42px] text-teal-800 hover:bg-teal-50 flex justify-center items-center gap-1.5 text-sm font-medium xl:px-3"
        onClick={() => { setSaved(load(key)); setName(''); setError(''); dialog.current?.showModal(); }}>
        <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-4-7 4z"/>
        </svg>
        <span className="hidden xl:inline">Saved views</span>
      </button>
      <dialog ref={dialog} className="w-[94vw] max-w-md bg-white rounded-xl p-4 text-teal-900 backdrop:bg-teal-950/35 shadow-xl" aria-label="Saved CRM views">
        <header className="flex justify-between items-center">
          <h2 className="font-semibold text-xl">Saved views</h2>
          <button className="size-10 bg-ios-gray-100 rounded-full text-xl" aria-label="Close saved views" onClick={() => dialog.current?.close()}>×</button>
        </header>
        <p className="text-xs text-ios-gray-600 mt-2">Save the current search, filters, sort and columns in this browser.</p>
        <form className="mt-3 flex gap-2" onSubmit={e => {
          e.preventDefault();
          if (!name.trim()) return;
          if (saved.some(s => s.name.toLowerCase() === name.trim().toLowerCase())) return setError('Choose a different name.');
          update([...saved, { name: name.trim(), options, visible }]);
        }}>
          <input className="flex-1 rounded-lg border border-ios-gray-300 px-2 min-w-0 min-h-[44px]" value={name} required maxLength={48}
            onChange={e => { setName(e.target.value); setError(''); }} placeholder="View name" aria-label="View name" />
          <button className="bg-teal-700 text-white font-semibold text-sm px-3 rounded-lg disabled:opacity-50" disabled={!name.trim()}>Save view</button>
        </form>
        {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
        <ul className="mt-4 divide-y divide-ios-gray-200">
          {saved.map(view => <li key={view.name} className="flex items-center gap-2 text-sm py-1">
            <button className="min-w-0 flex-1 py-2 text-left font-semibold hover:underline text-teal-800 break-words"
              onClick={() => { apply(view.options, view.visible); dialog.current?.close(); }}>
              {view.name}
              <span className="block font-normal text-xs text-ios-gray-600">
                {[views[view.options.view], view.options.type, view.options.relationship, view.options.query,
                  columns.find(c => c.key === view.options.sort)?.label + (view.options.descending ? ' ↓' : ' ↑')].filter(Boolean).join(' · ')}
              </span>
            </button>
            <button className="min-h-[44px] text-teal-800" aria-label={'Update saved view ' + view.name}
              onClick={() => { if (window.confirm('Replace “' + view.name + '” with the current search, filters, sort and columns?')) {
                update(saved.map(s => s === view ? { name: s.name, options, visible } : s));
              } }}>Update</button>
            <button className="min-h-[44px] text-red-700" aria-label={'Remove saved view ' + view.name}
              onClick={() => { if (window.confirm('Remove “' + view.name + '” from saved views?')) update(saved.filter(s => s !== view)); }}>Remove</button>
          </li>)}
        </ul>
      </dialog>
    </>
  );
}
