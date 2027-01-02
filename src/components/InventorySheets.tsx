import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store/AppContext';
import { normalizeDocuments } from '../lib/documents';
import { getFile } from '../lib/fileStore';
import { copyInitial, isInventoryPlan, isNativePlan, mirrorPlan, type PlanEntry } from '../lib/finalInventory';
import { categoryNames, prepareInventory } from '../lib/projectInventory';
import type { FinalInventory, InventoryItem, Project, ProjectFile } from '../types';

export const counts = (n: number) => n + (n === 1 ? ' item' : ' items');

export function Sheet({ title, children, close, wide }: { title: string; children: React.ReactNode; close: () => void; wide?: boolean }) {
  return <div className="fixed inset-0 z-[60] flex flex-col bg-black/40" onClick={close}>
    <div role="dialog" aria-label={title} aria-modal="true" onClick={e => e.stopPropagation()}
      onKeyDown={e => { if (e.key === 'Escape') close(); }}
      className={'relative mt-auto sm:m-auto sm:w-full bg-white rounded-t-3xl sm:rounded-3xl p-5 pb-[calc(env(safe-area-inset-bottom)+20px)] max-h-[95dvh] overflow-y-auto space-y-2 text-sm text-teal-900 ' +
        (wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}>
      <h2 className="text-lg font-bold mb-3 break-words">{title}</h2>
      {children}
      <button type="button" autoFocus onClick={close} className="w-full min-h-[44px] font-semibold text-ios-gray-600">Cancel</button>
    </div>
  </div>;
}

// A late download cannot populate another project's Final or overwrite edits.
// Only the current file's results are displayed. Saving is a separate action.
export function usePlanInventory(project: Project | null | undefined, file?: ProjectFile) {
  const projectId = project?.id;
  const id = file?.id;
  const [load, setLoad] = useState<{ id: string; projectId: string; entries?: PlanEntry[]; error?: string }>();
  useEffect(() => {
    if (!file || !id || !projectId) return;
    let active = true;
    async function read(file: ProjectFile, projectId: string) {
      const [blob, reader] = await Promise.all([getFile(file.id, projectId), import('../lib/readPlanInventory')]);
      if (!active) return;
      if (!blob) throw new Error('This file is unavailable. Check your connection and reopen the plan.');
      const entries = await reader.readPlanInventory(file, blob);
      if (active) setLoad({ projectId, id: file.id, entries });
    }
    read(file, projectId).catch(e => {
      if (active) setLoad({ projectId, id, error: e.message || 'This floor plan could not be read.' });
    });
    return () => { active = false; };
  }, [file, id, projectId]);
  const current = load && load.id === id && load.projectId === projectId ? load : undefined;
  const inventory = useMemo(() => current?.entries && file
    ? mirrorPlan(normalizeDocuments(project?.documents), file, current.entries)
    : undefined, [current, file, project?.documents]);
  return { inventory, entries: current?.entries, error: current?.error, loading: Boolean(file && !current) };
}

const primary = 'w-full min-h-[44px] rounded-xl px-3 font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-40';
const summary = (row: InventoryItem) => [
  [row.width, row.depth, row.height].filter(Boolean).join(' × '), row.destinationLocation,
].filter(Boolean).join(' · ');

export function FinalSourceSheet({ project, close, apply }: {
  project: Project; close: () => void; apply: (result: FinalInventory) => void;
}) {
  const { dispatch, state } = useApp();
  const docs = normalizeDocuments(project.documents);
  const saved = docs.finalInventory;
  const plans = docs.floorPlans.filter(isInventoryPlan).reverse();
  const [choice, setChoice] = useState(() => {
    const current = plans.find(f => f.id === saved?.source?.id);
    const latest = plans[0];
    return (current ? latest : plans.find(isNativePlan) ?? latest)?.id ?? 'initial';
  });
  const file = plans.find(f => f.id === choice);
  const { inventory, error, loading } = usePlanInventory(project, file);
  const final = choice === 'initial' ? copyInitial(docs.furniture) : inventory;
  const removed = final?.removed?.length ?? 0;
  const oldIds = new Set(saved?.items.map(i => i.id));
  const kept = final?.items.filter(i => oldIds.has(i.id)).length ?? 0;
  const dropped = oldIds.size - kept;
  return <Sheet title="Set Final Inventory" close={close}>
    <label className="block font-semibold">Use items from
      <select className="block mt-1 w-full min-h-11 text-base bg-ios-gray-100 rounded-lg px-2"
        value={choice} onChange={e => setChoice(e.target.value)}>
        {plans.map((f,i) => <option key={f.id} value={f.id}>
          {f.name}{saved?.source?.id === f.id ? ' (current)' : i === 0 && plans.length > 1 ? ' (latest)' : ''}
        </option>)}
        <option value="initial">Copy Initial Inventory ({docs.furniture.length})</option>
      </select>
    </label>
    {!plans.length && <p className="text-ios-gray-600">Attach a .sh3d, .sh3x or PDF with a readable inventory table to use a floor plan.</p>}
    {loading && <p role="status">Reading inventory…</p>}
    {error && <p role="alert" className="bg-amber-50 rounded-lg p-3 text-amber-900">{error}</p>}
    {final && <>
      <p className="text-ios-gray-600">{counts(final.items.length)}{removed > 0 && ' · ' + removed + ' excluded'}
        {file && (isNativePlan(file) ? ' · All floors · Inches' : ' · Review the PDF measurements before saving.')}</p>
      <div className="max-h-[32dvh] overflow-auto divide-y divide-ios-gray-200">
        {final.items.map(row => <div key={row.id} className="flex items-center gap-2 py-2">
          <span className="w-8 text-center text-teal-700 text-xs break-words">{row.itemNumber}</span>
          <div className="min-w-0 flex-1 break-words">
            <div className="font-semibold">{row.item}</div>
            <div className="text-xs text-ios-gray-600">{summary(row)}</div>
          </div>
          <span className="text-xs text-ios-gray-600">{categoryNames[row.category ?? 'furniture']}</span>
        </div>)}
      </div>
      {saved && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
        {choice === 'initial' ? 'Copying Initial replaces Final, including any edits and exclusions.' :
          'The plan will update names, measurements and rooms in Final. ' + (dropped ? counts(dropped) + ' will leave Final.' : '')}
      </p>}
      <p className="text-xs text-ios-gray-600">Initial Inventory and your original files stay unchanged.</p>
      <button type="button" className={primary} disabled={!final.items.length && !removed}
        onClick={() => apply(final)}>{saved ? 'Replace Final Inventory' : 'Use for Final'}</button>
    </>}
    {state.activeTab !== 'floorplans' && <button className="w-full min-h-11 font-semibold text-teal-700" type="button"
      onClick={() => { close(); dispatch({ type: 'SET_ACTIVE_TAB', tab: 'floorplans' }); }}>Open Floor Plans</button>}
  </Sheet>;
}

export function SelectItemsSheet({ rows, restore, close, apply }: {
  rows: InventoryItem[]; restore?: boolean; close: () => void; apply: (ids: Set<string>) => void;
}) {
  const [ids, setIds] = useState(new Set<string>());
  const [query, setQuery] = useState('');
  const action = restore ? 'Restore' : 'Remove';
  const visible = prepareInventory(rows).sheets.map(s => ({
    ...s, items: s.items.filter(row => [row.itemNumber, row.item, row.destinationLocation, row.originLocation]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase())),
  }));
  const matches = visible.flatMap(s => s.items);
  const all = matches.every(row => ids.has(row.id));
  function toggle(list: InventoryItem[], add: boolean) {
    const updated = new Set(ids);
    for (const row of list) {
      if (add) updated.add(row.id);
      else updated.delete(row.id);
    }
    setIds(updated);
  }
  return <Sheet title={action + ' items'} close={close}>
    <input type="search" aria-label="Search inventory" placeholder="Search items or rooms" value={query}
      onChange={e => setQuery(e.target.value)} className="w-full rounded-xl border border-ios-gray-300 px-3 py-2" />
    <button type="button" className="text-teal-700 font-semibold min-h-10" disabled={!matches.length}
      onClick={() => toggle(matches, !all)}>{!matches.length ? 'No matches' : all ? 'Deselect all shown' : 'Select all shown'}</button>
    <div className="max-h-[42dvh] overflow-auto divide-y divide-ios-gray-200">
      {visible.filter(s => s.items.length).map(s => <div key={s.category}>
        <h3 className="sticky top-0 bg-teal-50 text-xs font-bold py-1.5 px-2">{categoryNames[s.category]}</h3>
        {s.items.map(row => <label key={row.id} className="flex items-center gap-3 px-2 min-h-11 py-2 cursor-pointer">
          <input type="checkbox" className="w-5 h-5 shrink-0 accent-teal-700"
            checked={ids.has(row.id)} onChange={e => toggle([row], e.target.checked)} />
          <span className="min-w-0 break-words">{[row.itemNumber, row.item || 'Untitled item'].filter(Boolean).join(' · ')}
            <span className="block text-xs text-ios-gray-600">{summary(row)}</span>
          </span>
        </label>)}
      </div>)}
    </div>
    <button type="button" disabled={!ids.size} className={primary + (restore ? '' : ' !bg-red-600')}
      onClick={() => apply(ids)}>{action} {counts(ids.size)}</button>
  </Sheet>;
}
