import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import { can } from '../lib/access';
import { normalizeDocuments } from '../lib/documents';
import { isInventoryPlan, isNativePlan } from '../lib/finalInventory';
import { compareInventory, inchesOf, rowDetails, type ComparisonRow } from '../lib/inventoryComparison';
import { inventoryNumber } from '../lib/inventoryTracking';
import { equal } from '../lib/sameStoredValue';
import type { FinalInventory, InventoryItem, InventoryVersion, Project, ProjectDocuments } from '../types';
import { usePlanInventory } from './InventorySheets';

type Props = {
  project: Project;
  final?: FinalInventory;
  edit: (version: InventoryVersion, row: InventoryItem) => void;
  close: () => void;
};
type Room = NonNullable<ProjectDocuments['roomDimensions']>[number];
type Draft = { base: Room[]; value: Room; editing?: boolean };
const input = 'w-full min-w-0 px-2 min-h-11 rounded-lg bg-white text-base sm:text-sm font-normal border border-ios-gray-300';
const action = 'px-2.5 min-h-11 text-[13px] rounded-lg text-teal-800 font-semibold hover:bg-teal-50 disabled:opacity-50';
const fill = 'px-3 min-h-11 text-[13px] rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50';
const flags = {
  'Review': (r:ComparisonRow) => r.attention,
  'Differences': (r:ComparisonRow) => !!(r.edits.length || r.changed.length),
  'Unplaced': (r:ComparisonRow) => !!r.unplaced,
  'Size alerts': (r:ComparisonRow) => !!r.size,
  'All': () => true,
};
const variants = ['initial','final','plan'] as const;

function RoomMeasurements({ project, names, rooms, draft, change }: {
  project: Project; names: string[]; rooms: Room[];
  draft?: Draft; change:(next?: Draft) => void;
}) {
  const { state, canEditProject, updateDocuments } = useApp();
  const editable = can(state.access.level,'editDocuments') && canEditProject(project);
  const [saved, setSaved] = useState(false);
  const size = draft?.value;
  const invalid = !size?.name.trim() || !inchesOf(size.width) || !inchesOf(size.depth);
  const stale = draft && !equal(draft.base,rooms);
  const patch = (values:Partial<Room>) => {
    setSaved(false);
    change({editing:draft?.editing,base:draft?.base ?? rooms,value:{name:'',width:'',depth:'',...size,...values}});
  };
  function save(room: Room, remove = false) {
    if (!editable || stale || (invalid && !remove)) return;
    const current = rooms.filter(r => r.name.toLowerCase() !== room.name.trim().toLowerCase());
    if (current.length !== rooms.length && !window.confirm((remove ? 'Remove' : 'Replace') + ' the saved dimensions for ' + room.name + '?')) return;
    if (!remove) current.push({name:room.name.trim(), width:room.width.trim(), depth:room.depth.trim()});
    updateDocuments(project.id,docs => ({...docs,roomDimensions:current}));
    change();
    setSaved(true);
  }
  return <details className="rounded-xl border border-ios-gray-200 bg-white px-3">
    <summary className="min-h-11 py-3 cursor-pointer font-semibold text-teal-800">Room dimensions ({rooms.length})</summary>
    <p className="text-xs text-ios-gray-600 mb-2">Check rectangular rooms against the item's width and depth in either straight orientation. Enter inches or include units such as 10 ft or 275 cm. A saved measurement takes priority for that room in this project.</p>
    {rooms.map(room => <div key={room.name} className="flex flex-wrap gap-x-2 items-center border-t border-ios-gray-100">
      <div className="min-w-0 flex-1">{room.name} · {room.width} × {room.depth}</div>
      {editable && <div>
        <button type="button" className={action} disabled={!!draft} onClick={() => { setSaved(false); change({base:rooms,value:room,editing:true}); }}>Edit</button>
        <button type="button" className={action + ' text-rose-700'} disabled={!!draft} onClick={() => save(room,true)}>Remove</button>
      </div>}
    </div>)}
    {editable && <form className="space-y-2 pb-2" onSubmit={e => { e.preventDefault(); if (size) save(size); }}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-semibold">
        <label className="col-span-2">Room name
          <input list="measured-rooms" className={input} required maxLength={125} value={size?.name ?? ''} placeholder="Destination room"
            disabled={draft?.editing} onChange={e => patch({ name:e.target.value })} />
        </label>
        <datalist id="measured-rooms">{names.map(n => <option key={n} value={n} />)}</datalist>
        <label>Room width<input className={input} required maxLength={50} placeholder="10 ft" value={size?.width ?? ''}
          onChange={e => patch({ width:e.target.value })} /></label>
        <label>Room depth<input className={input} required maxLength={50} placeholder="12 ft" value={size?.depth ?? ''}
          onChange={e => patch({ depth:e.target.value })} /></label>
      </div>
      {stale && <p role="alert" className="text-rose-700">Room sizes changed elsewhere. Reset before editing.</p>}
      {size?.width && !inchesOf(size.width) || size?.depth && !inchesOf(size.depth) ?
        <p role="alert" className="text-amber-800">Use positive measurements in inches, ft, cm, mm or m.</p> : null}
      <div className="flex gap-2 items-center">
        <button className={fill} disabled={stale || invalid}>Save room</button>
        {draft && <button type="button" className={action} onClick={() => change()}>Reset</button>}
        {saved && <span role="status" className="text-teal-800">Measurements updated.</span>}
      </div>
    </form>}
  </details>;
}

function DifferenceCard({ row, edit, hasPlan, preview }: {
  row: ComparisonRow; edit: Props['edit']; hasPlan: boolean; preview: boolean;
}) {
  return <article className="bg-white rounded-xl border border-ios-gray-200 p-3 space-y-2">
    <h3 className="font-semibold text-base">{row.name}</h3>
    {row.attention && <div className="flex flex-wrap gap-1 text-xs font-semibold">
      {[row.unplaced,row.size].filter(Boolean).map(v => <span key={v} className="rounded-md bg-rose-50 text-rose-800 px-2 py-1">{v}</span>)}
      {row.edits.map(v => <span key={v} className="rounded-md bg-amber-50 text-amber-900 px-2 py-1">{v}</span>)}
      {!!row.changed.length && <span className="rounded-md bg-teal-50 text-teal-800 px-2 py-1">{row.changed.join(' · ')} changed</span>}
      {row.unknown && <span className="rounded-md bg-ios-gray-100 text-ios-gray-600 px-2 py-1">{row.unknown}</span>}
    </div>}
    <div className="grid sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-ios-gray-200">
      {variants.map((source,i) => {
        const detail = rowDetails(row,source);
        const item = source !== 'plan' && row[source];
        const label = ['Initial',preview ? 'Final preview' : 'Final','Floor plan'][i];
        const dimsChanged = row.changed.some(d => d === 'Width' || d === 'Depth' || d === 'Height');
        return <div key={source} className="py-2 sm:py-0 sm:px-2 first:pl-0 min-w-0 text-[13px]">
          <div className="font-semibold text-teal-700">{label}</div>
          {detail ? <>
            <div className="font-medium">{detail.item}</div>
            <div className={dimsChanged ? 'text-amber-900 font-semibold' : 'text-ios-gray-600'}>{detail.measurements}</div>
            {detail.room && <div className={row.changed.includes('Destination') ? 'text-amber-900 font-semibold' : ''}>{detail.room}</div>}
            {detail.details && <div className="text-xs text-ios-gray-600">{detail.details}</div>}
          </> : <span className="text-ios-gray-500">{source === 'plan' && !hasPlan ? 'Unavailable' : source === 'final' && row.excluded ? 'Removed' : '—'}</span>}
          {item && <button type="button" className={action + ' -ml-2 underline underline-offset-2'}
            onClick={() => edit(source === 'initial' ? 'Initial' : 'Final',item)}>Open {label}</button>}
        </div>;
      })}
    </div>
    {row.roomInfo && <p className="border-t border-ios-gray-100 pt-2 text-xs text-ios-gray-600">{row.roomInfo}</p>}
  </article>;
}

export function InventoryComparison({ project, final, edit, close }: Props) {
  const { dispatch } = useApp();
  const docs = normalizeDocuments(project.documents);
  const rooms = docs.roomDimensions ?? [];
  const plans = docs.floorPlans.filter(isInventoryPlan).reverse();
  const [fileId,setFileId] = useState(() => plans[0]?.id ?? '');
  const file = plans.find(f => f.id === fileId);
  const { entries, error, loading } = usePlanInventory(project,file);
  const [draft,change] = useState<Draft>();
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<keyof typeof flags>('Review');
  const [max,setMax] = useState(40);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  },[]);
  function leave(fn: () => void) {
    if (!draft || window.confirm('Discard unsaved room measurements?')) { close(); fn(); }
  }
  const rows = useMemo(() => compareInventory(docs.furniture,final,entries,rooms),[docs.furniture,final,entries,rooms]);
  const names = [...new Set(rows.flatMap(r => [r.initial?.destinationLocation,r.final?.destinationLocation,r.plan?.destination])
    .filter((v): v is string => !!v))].sort();
  const term = query.trim().toLowerCase();
  const found = !term ? rows : rows.filter(r => [
    r.name,r.initial?.item,r.plan?.item,r.initial?.itemNumber,r.final?.itemNumber,r.initial?.destinationLocation,r.final?.destinationLocation,
    r.plan?.destination, ...(r.initial ? [inventoryNumber(project.id,r.initial)] : []), ...(r.final ? [inventoryNumber(project.id,r.final)] : []),
  ].some(value => value?.toLowerCase().includes(term)));
  const visible = found.filter(flags[filter]);
  const dismiss = () => leave(() => {});
  return <dialog ref={dialog} aria-labelledby="compare-inventory-title" onCancel={e => { e.preventDefault(); dismiss(); }}
    className="w-[min(96vw,880px)] max-w-none max-h-[94dvh] p-0 rounded-2xl text-sm text-teal-950 backdrop:bg-black/50">
    <div className="flex flex-col max-h-[94dvh] [overflow-wrap:anywhere]">
      <header className="flex items-center gap-2 px-3 sm:px-5 py-2 border-b border-ios-gray-200">
        <h2 id="compare-inventory-title" className="text-lg font-semibold flex-1">Compare inventory</h2>
        <button type="button" onClick={dismiss} className={action}>Close</button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain bg-ios-gray-50 space-y-3 p-3 sm:p-5 pb-[calc(16px+env(safe-area-inset-bottom))]">
        <div className="flex flex-wrap gap-2 items-end">
          {!!plans.length && <label className="flex-1 min-w-[150px] font-semibold">Compare with
            <select className={input} value={fileId} onChange={e => { setFileId(e.target.value); setMax(40); }}>
              {plans.map((f,i) => <option key={f.id} value={f.id}>{f.name}{f.id === final?.source?.id ? ' (Final source)' : !i ? ' (latest)' : ''}</option>)}
              <option value="">Inventory only</option>
            </select>
          </label>}
          <button type="button" className={action + ' border bg-white'} onClick={() => leave(() =>
            dispatch({type:'SET_ACTIVE_TAB',tab:'floorplans'}))}>{plans.length ? 'Open floor plans' : 'Add floor plan'}</button>
        </div>
        {loading && <p role="status">Reading the selected plan…</p>}
        {error && <p role="alert" className="text-amber-900">{error}</p>}
        {!loading && <p className="text-xs text-ios-gray-600">
          {!final && 'Final has not been started. '}
          {entries && file && isNativePlan(file) ? 'Size alerts check the rotated furniture footprint against drawn room boundaries. ' :
            'Without Sweet Home room outlines, room assignments and manual dimensions are used. '}
          W × D × H in inches unless labeled. Repeated names may need verification. Comparing leaves your lists unchanged.
        </p>}
        <RoomMeasurements project={project} rooms={rooms} names={names} draft={draft} change={change} />
        <input type="search" aria-label="Search comparison" value={query} onChange={e => { setQuery(e.target.value); setMax(40); }}
          className={input} placeholder="Find an item, room or number" />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter comparison">
          {(Object.keys(flags) as (keyof typeof flags)[]).map(f => <button key={f} type="button" aria-pressed={filter === f}
            onClick={() => { setFilter(f); setMax(40); }}
            className="rounded-lg border border-ios-gray-200 px-2 bg-white text-teal-800 min-h-11 text-xs font-semibold aria-pressed:bg-teal-800 aria-pressed:text-white">
            {f} ({found.filter(flags[f]).length})</button>)}
        </div>
        {!visible.length && !loading && <p className="py-6 text-center text-ios-gray-600">{rows.length ? 'No items in this view.' : 'No inventory items yet.'}</p>}
        {visible.slice(0,max).map((row,i) => <DifferenceCard row={row} key={i} hasPlan={!!entries} preview={!!final && !docs.finalInventory}
          edit={(version,item) => leave(() => edit(version,item))} />)}
        {visible.length > max && <button className={action + ' w-full'} onClick={() => setMax(max+40)}>Show more items</button>}
      </div>
    </div>
  </dialog>;
}
