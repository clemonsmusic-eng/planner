import { useEffect, useState } from 'react';
import { useApp } from '../store/AppContext';
import { InventoryPrintSheet } from '../components/InventoryPrintSheet';
import { InventoryComparison } from '../components/InventoryComparison';
import { InventoryTracking } from '../components/InventoryTracking';
import { inventoryNumber,physicalId } from '../lib/inventoryTracking';
import { can } from '../lib/access';
import { Card } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { ProjectDocHeader, NoProjectState } from '../components/ProjectDocHeader';
import { counts, FinalSourceSheet, SelectItemsSheet, Sheet, usePlanInventory } from '../components/InventorySheets';
import { InventoryImportSheet } from '../components/InventoryImportSheet';
import { normalizeDocuments } from '../lib/documents';
import { copyInitial, isInventoryPlan, isNativePlan, removeFinalRows, restoreFinalRows } from '../lib/finalInventory';
import { useIsWideLayout } from '../lib/useMediaQuery';
import { categoryNames, emptyInventoryItem, moveInventoryItem, prepareInventory, type InventorySheet } from '../lib/projectInventory';
import { downloadBlob, inventoryToPdf, inventoryToXlsx } from '../lib/inventoryExport';
import type { FinalInventory, InventoryCategory, InventoryItem, InventoryVersion, Project } from '../types';

type Row = InventorySheet['items'][number];
const fieldNames = {
  itemNumber: 'Item number', item: 'Item', width: 'Width', depth: 'Depth', height: 'Height',
  originLocation: 'Origination Location', destinationLocation: 'Destination Location', comments: 'Comments',
};
type Field = keyof typeof fieldNames;
const fields = Object.keys(fieldNames) as Field[];

export function ProjectInventoryPage() {
  const { state, activeProject, updateDocuments, dispatch, canEditProject } = useApp();
  const wide = useIsWideLayout();
  const [version, setVersion] = useState<InventoryVersion>('Initial');
  const [sourceOpen, setSourceOpen] = useState(false);
  const [selection, setSelection] = useState<'remove' | 'restore'>();
  const [category, setCategory] = useState<InventoryCategory>('furniture');
  const [expanded, setExpanded] = useState<string>();
  const [wishlistOnly, setWishlistOnly] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [focusItem, setFocusItem] = useState<string>();
  const [trackingId,setTrackingId] = useState<string>();
  const [printOpen,setPrintOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [options, setOptions] = useState<string>();
  const [deleting, setDeleting] = useState<Set<string>>();
  const docs = normalizeDocuments(activeProject?.documents);
  const isFinal = version === 'Final';
  const plans = docs.floorPlans.filter(isInventoryPlan);
  const native = plans.filter(isNativePlan);
  // A single Sweet Home file can supply a live view without modifying the
  // project on navigation. Save a snapshot on the first intentional edit.
  const auto = usePlanInventory(activeProject, isFinal && !docs.finalInventory && native.length === 1 ? native[0] : undefined);
  useEffect(() => {
    if (!focusItem || auto.loading) return;
    const frame = requestAnimationFrame(() => {
      const input = document.getElementById('inventory-item-' + focusItem);
      input?.focus({ preventScroll:true });
      input?.scrollIntoView({ block:'center', inline:'nearest' });
      setFocusItem(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusItem, auto.loading]);
  if (!activeProject) {
    return <NoProjectState title="Project Inventory" message="Pick a project to see its inventory." />;
  }

  const projectId = activeProject.id;
  const editable = can(state.access.level,'editDocuments') && canEditProject(activeProject);
  const locations = state.lists.find(l => l.id === 'locations')?.items ?? [];
  const final = docs.finalInventory ?? auto.inventory;
  const items = isFinal ? final?.items ?? [] : docs.furniture;
  const removed = final?.removed ?? [];
  const source = final?.source;
  const attached = plans.findIndex(p => p.id === source?.id);
  const newer = attached >= 0 && attached < plans.length - 1;
  const preview = isFinal && !!auto.inventory && !docs.finalInventory;
  const tracking = items.find(row => row.id === trackingId);
  const photoCounts = new Map<string,number>();
  for (const photo of docs.photos.Inventory ?? []) {
    const key = photo.inventoryItemId;
    if (key) photoCounts.set(key,(photoCounts.get(key) ?? 0) + 1);
  }
  const term = query.trim().toLowerCase();
  const prepared = prepareInventory(items, wishlistOnly);
  const sheets = !term ? prepared.sheets : prepared.sheets.map(s => ({...s, items:s.items.filter(row => {
    const number = inventoryNumber(projectId,row);
    return [row.itemNumber,row.item,row.originLocation,row.destinationLocation,row.disposition || 'Undecided',
      row.trackingStatus || 'Not started',number,number.replace(/-/g,'')].some(v => v?.toLowerCase().includes(term));
  })}));
  const results = sheets.flatMap(s => s.items);
  const sheet = sheets.find(s => s.category === category)!;
  const selected = sheet.items.find(r => r.id === options);
  const removing = items.filter(r => deleting?.has(r.id));
  const wishlistCount = items.filter(i => i.wishlist).length;

  function change(fn: (rows: InventoryItem[]) => InventoryItem[]) {
    if (!editable) return;
    updateDocuments(projectId, current => {
      if (isFinal) {
        const saved = current.finalInventory ?? final ?? { items: [] };
        return { ...current, finalInventory: { ...saved, items: fn(saved.items), edited: true } };
      }
      // Pin legacy numbers on the first edit so changing one label cannot shift the others.
      const rows = current.furniture.some(r => r.itemNumber == null) ? prepareInventory(current.furniture).numbered : current.furniture;
      return { ...current, furniture: fn(rows) };
    });
  }

  function saveFinal(value: FinalInventory) {
    if (!editable) return;
    updateDocuments(projectId, current => ({ ...current, finalInventory: value }));
  }

  function startFinal(value: FinalInventory) {
    saveFinal(value);
    setSourceOpen(false);
    setQuery('');
    setWishlistOnly(false);
    openSheet(value.items[0]?.category ?? 'furniture');
  }

  function importRows(rows: InventoryItem[], replace: boolean) {
    if (!rows.length) return;
    if (replace && isFinal) saveFinal({ items: rows });
    else change(current => replace ? rows : [...current, ...rows]);
    setImportOpen(false);
    setQuery('');
    setWishlistOnly(false);
    openSheet(rows[0].category ?? 'furniture');
    setNotice('Imported ' + counts(rows.length) + ' into ' + version + ' Inventory.');
  }

  function switchVersion(next: InventoryVersion) {
    if (version === next) return;
    setVersion(next);
    setQuery('');
    setNotice('');
    setWishlistOnly(false);
    const target = next === 'Initial' ? docs.furniture : final?.items;
    openSheet(target?.some(r => !r.category || r.category === 'furniture') ? 'furniture' : target?.[0]?.category ?? 'furniture');
  }

  function editCompared(target: InventoryVersion, row: InventoryItem) {
    setCompareOpen(false);
    setQuery('');
    setWishlistOnly(false);
    setVersion(target);
    openSheet(row.category ?? 'furniture');
    setExpanded(row.id);
    setFocusItem(row.id);
  }

  function confirmRemove() {
    if (!deleting) return;
    if (isFinal && final) saveFinal(removeFinalRows(final, deleting));
    if (!isFinal) change(rows => rows.filter(r => !deleting.has(r.id)));
    setDeleting(undefined);
    setExpanded(undefined);
  }

  function patch(id: string, fields: Partial<InventoryItem>) {
    change(rows => rows.map(r => r.id === id ? { ...r, ...fields } : r));
  }

  function openSheet(next: InventoryCategory) {
    setCategory(next);
    setExpanded(undefined);
    setOptions(undefined);
  }

  function addRow() {
    setQuery('');
    const row = emptyInventoryItem(sheet, wishlistOnly);
    change(rows => [...rows, row]);
    setExpanded(row.id);
    requestAnimationFrame(() => {
      const input = document.getElementById('inventory-item-' + row.id);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  function moveRow(row: Row, dest: InventorySheet) {
    setQuery('');
    change(rows => moveInventoryItem(rows, row.id, dest.category));
    openSheet(dest.category);
    setExpanded(row.id);
    requestAnimationFrame(() => document.getElementById('inventory-item-' + row.id)?.scrollIntoView({ block: 'center' }));
  }

  const editor = (row: Row, field: Field) => {
    const location = field === 'originLocation' || field === 'destinationLocation';
    const short = ['itemNumber', 'width', 'depth', 'height'].includes(field);
    const common = {
      'aria-label': fieldNames[field],
      value: row[field], disabled:!editable,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => patch(row.id, { [field]: e.target.value }),
      className: 'block w-full min-w-0 text-teal-900 focus:outline-none focus:ring-inset focus:ring-2 focus:ring-teal-500 ' +
        (wide ? 'bg-transparent px-2 py-2.5 !text-sm focus:bg-white ' : 'min-h-[44px] bg-white border border-ios-gray-300 rounded-xl px-3 py-2 text-base ') +
        (short ? 'text-center tabular-nums ' : '') + (field === 'itemNumber' ? 'font-semibold' : ''),
    };
    if (field === 'comments') return <textarea {...common} rows={wide ? 1 : 3} placeholder={wide ? '' : 'Condition, handling notes…'}
      className={common.className + ' resize-y [field-sizing:content]'} />;
    const wrap = wide && !short;
    const input = <input {...common} type="text" id={field === 'item' ? 'inventory-item-' + row.id : undefined}
      className={common.className + (wrap ? ' absolute inset-0 h-full opacity-0 focus:opacity-100' : '')}
      title={wide ? row[field] : undefined}
      autoComplete="off" list={location ? 'inventory-locations' : undefined}
      placeholder={field === 'item' ? 'Item name' : !wide && location ? 'Choose or type a location' : ''}
      inputMode={field === 'width' || field === 'height' ? 'decimal' : 'text'} />;
    // Let long place and item names wrap until the user focuses the editor.
    if (!wrap) return input;
    return <div className="relative group">
      <span aria-hidden="true" className="block px-2 py-2.5 min-h-10 break-words text-teal-900 group-focus-within:invisible">
        {row[field] || (field === 'item' && <span className="text-ios-gray-400">Item name</span>)}
      </span>
      {input}
    </div>;
  };
  const wishlist = (row: Row) => (
    <button type="button" disabled={!editable} onClick={() => patch(row.id, { wishlist: !row.wishlist })}
      aria-pressed={row.wishlist} aria-label={(row.wishlist ? 'Remove from wishlist' : 'Add to wishlist') + ' · ' + (row.item || row.itemNumber)}
      className="flex h-11 w-full min-w-10 items-center justify-center text-teal-700 hover:bg-teal-50 rounded-lg">
      <HeartIcon filled={row.wishlist} className={'w-5 h-5 ' + (row.wishlist ? '' : 'text-ios-gray-400')} />
    </button>
  );
  const track = (row: Row) => {
    const count = photoCounts.get(physicalId(row)) ?? 0;
    const number = inventoryNumber(projectId,row);
    return <button type="button" title={'ID ' + number} aria-label={'Track ' + (row.item || row.itemNumber) + ' · ' + number}
      className="min-h-11 flex items-center justify-between gap-1 flex-wrap lg:block w-full text-left text-xs px-2 py-1 rounded-lg hover:bg-teal-50 text-teal-800"
      onClick={() => {
        if (preview) { setNotice('Save Final before adding photos or tracking a preview item.'); return; }
        setTrackingId(row.id);
      }}>
      <span className="flex items-center gap-1 font-semibold flex-wrap">
        <svg aria-hidden="true" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
          <path d="M3 6h4l2-3h6l2 3h4v14H3Z"/><circle cx="12" cy="13" r="4"/>
        </svg>
        {count > 0 && count} {row.disposition || 'Track item'}{row.trackingStatus && ' · ' + row.trackingStatus}
      </span>
      <span className="block lg:mt-0.5 text-[11px] lg:text-[10px] tabular-nums text-ios-gray-600">{number}</span>
    </button>;
  };
  const actions = (row: Row) => editable && (
    <div className="flex items-center font-semibold">
      <button type="button" className="min-h-11 flex-1 text-teal-700 rounded-lg hover:bg-teal-50"
        title="Move to another section" onClick={() => setOptions(row.id)} aria-label={'Options for ' + (row.item || row.itemNumber)}>
        {wide ? '•••' : 'Move item'}
      </button>
      <button type="button" onClick={() => setDeleting(new Set([row.id]))} title={'Remove from ' + version}
        aria-label={'Remove ' + (row.item || row.itemNumber) + ' from ' + version}
        className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg text-red-600 hover:bg-red-50">
        <TrashIcon />{!wide && 'Remove'}
      </button>
    </div>
  );

  return (
    <div className="flex flex-col h-full">
      <ProjectDocHeader title="Project Inventory" subtitle={counts(items.length) + (wishlistCount ? ' · ' + wishlistCount + ' on wishlist' : '')} />
      <div className="bg-white px-3 sm:px-4 pt-2 flex items-center gap-2 text-sm font-semibold">
        <div role="group" aria-label="Inventory version" className="inline-flex rounded-xl bg-ios-gray-100 p-1">
          {(['Initial', 'Final'] as const).map(v => (
            <button type="button" key={v} aria-pressed={version === v} onClick={() => switchVersion(v)}
              className={'px-4 sm:px-6 min-h-9 rounded-lg ' + (v === version ? 'bg-white shadow-sm text-teal-800' : 'text-ios-gray-600')}>
              {v}<span className="hidden sm:inline"> Inventory</span>
            </button>
          ))}
        </div>
        {isFinal && editable && <button type="button" onClick={() => setSourceOpen(true)}
          className="ml-auto text-teal-700 bg-teal-50 px-3 min-h-11 rounded-xl text-xs sm:text-sm hover:bg-teal-100">
          {newer ? 'Review new plan' : 'Sync from plan'}
        </button>}
      </div>
      {isFinal && (source || !!removed.length) && <div className="flex items-center gap-2 bg-white px-4 pt-1 text-xs text-ios-gray-600">
        {source && <span className="truncate" title={source.name}>
          {attached === -1 ? 'File removed · Saved copy' : final?.edited ? 'Edited' : docs.finalInventory ? 'Saved' : 'Preview'} · {source.name}
        </span>}
        {editable && auto.inventory && !docs.finalInventory && <button type="button" onClick={() => saveFinal(auto.inventory!)}
          className="ml-auto shrink-0 font-semibold min-h-9 text-teal-700">Save Final</button>}
        {editable && !!removed.length && <button type="button" onClick={() => setSelection('restore')}
          className="ml-auto shrink-0 font-semibold min-h-9 text-teal-700">Restore ({removed.length})</button>}
      </div>}
      <div className="bg-white border-b border-ios-gray-200">
        <nav aria-label="Inventory sections" className="grid grid-cols-4 sm:flex sm:gap-4 px-2 sm:px-4">
          {sheets.map(s => (
            <button key={s.category} type="button" onClick={() => openSheet(s.category)}
              aria-current={s.category === category ? 'page' : undefined}
              className={'flex flex-col sm:flex-row justify-center items-center gap-0.5 sm:gap-2 sm:px-2 py-2 text-xs sm:text-sm font-semibold border-b-2 ' +
                (s.category === category ? 'border-teal-600 text-teal-800' : 'border-transparent text-ios-gray-600 hover:text-teal-700')}>
              {categoryNames[s.category]}
              <span className={'tabular-nums rounded-full px-2 py-0.5 text-xs ' +
                (s.category === category ? 'bg-teal-50 text-teal-800' : 'bg-ios-gray-100')}>{s.items.length}</span>
            </button>
          ))}
        </nav>
      </div>
      <div className="px-2 sm:px-4 py-2 bg-white flex items-center gap-1.5 sm:gap-2 border-b border-ios-gray-200 text-xs sm:text-sm font-semibold">
        <button type="button" onClick={() => setWishlistOnly(v => !v)} aria-pressed={wishlistOnly} aria-label="Wishlist"
          className={'p-2 sm:px-3 min-h-10 min-w-10 rounded-lg flex items-center justify-center gap-1.5 ' +
            (wishlistOnly ? 'bg-teal-600 text-white' : 'bg-ios-gray-100 text-ios-gray-600 hover:bg-ios-gray-200')}>
          <HeartIcon filled={wishlistOnly} className="w-4 h-4" /><span className="hidden min-[390px]:inline">Wishlist</span>
        </button>
        <button type="button" aria-label="Remove items" title="Remove items" onClick={() => setSelection('remove')}
          disabled={!editable || !results.length}
          className="ml-auto min-h-10 min-w-10 sm:px-3 flex gap-1.5 items-center justify-center rounded-lg text-red-600 hover:bg-red-50 disabled:opacity-40">
          <TrashIcon /><span className="hidden sm:inline">Remove items</span>
        </button>
        <button type="button" onClick={() => { setNotice(''); setImportOpen(true); }} disabled={auto.loading || !editable}
          className="min-h-10 px-2 sm:px-3 rounded-lg bg-ios-gray-100 text-teal-800 hover:bg-ios-gray-200 disabled:opacity-40">Import</button>
        <button type="button" onClick={() => setExportOpen(true)} disabled={!!(wishlistOnly || term || isFinal) && !results.length}
          className="min-h-10 px-2 sm:px-3 rounded-lg bg-ios-gray-100 text-teal-800 hover:bg-ios-gray-200 disabled:opacity-40">Export</button>
        <button type="button" onClick={addRow} disabled={auto.loading || !editable}
          className="min-h-10 px-2 sm:px-3 rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-40">+ Add Item</button>
      </div>
      <div className="flex gap-1.5 bg-white px-2 sm:px-4 py-1.5 items-center border-b border-ios-gray-200">
        <input type="search" aria-label="Search all inventory sections" placeholder={wide ? 'Search by item, room, ID or status' : 'Item or ID'}
          className="flex-1 min-w-0 px-2 bg-ios-gray-100 rounded-lg text-base sm:text-sm min-h-10"
          value={query} onChange={e => setQuery(e.target.value)} />
        <button type="button" onClick={() => setCompareOpen(true)}
          className="min-h-10 rounded-lg bg-teal-50 text-teal-800 hover:bg-teal-100 px-2 text-xs sm:text-sm font-semibold">Compare</button>
        <button type="button" disabled={!results.length || preview}
          className="min-h-10 rounded-lg bg-teal-50 text-teal-800 hover:bg-teal-100 px-2 text-xs sm:text-sm font-semibold disabled:opacity-40"
          onClick={() => setPrintOpen(true)}>Print &amp; QR</button>
      </div>
      {notice && <div role="status" className="px-4 py-2 text-sm bg-teal-50 text-teal-900">{notice}</div>}
      <datalist id="inventory-locations">{locations.map(loc => <option key={loc} value={loc} />)}</datalist>
      <div key={version + category} className="flex-1 min-h-0 overflow-auto p-3 lg:px-4 lg:pt-0">
        {auto.loading ? <p role="status" className="p-8 text-center text-teal-800">Reading floor plan…</p>
        : isFinal && !final && !editable ? <p className="p-6 text-center text-sm">No saved Final Inventory.</p>
        : isFinal && !final ? (
          <div className="mx-auto max-w-sm text-center my-6 sm:my-12 px-4 py-6 bg-white rounded-2xl shadow-sm">
            <h2 className="text-lg font-bold text-teal-900">Start Final Inventory</h2>
            {auto.error && <p role="alert" className="text-sm mt-2 text-amber-900">{auto.error}</p>}
            <p className="text-sm mt-2 mb-4 text-ios-gray-600">
              Use a floor plan or start with a copy of Initial Inventory. Changes here won’t affect Initial.
            </p>
            <button type="button" onClick={() => plans.length ? setSourceOpen(true) : dispatch({ type: 'SET_ACTIVE_TAB', tab: 'floorplans' })}
              className="bg-teal-600 text-white px-4 min-h-11 rounded-xl w-full font-semibold">
              {plans.length ? 'Choose floor plan' : 'Add a floor plan'}
            </button>
            {!!docs.furniture.length && <button type="button" onClick={() => startFinal(copyInitial(docs.furniture))}
              className="mt-2 bg-teal-50 text-teal-800 px-4 min-h-11 rounded-xl w-full font-semibold">
              Copy Initial Inventory ({docs.furniture.length})
            </button>}
            <button type="button" onClick={addRow} className="mt-1 min-h-11 text-teal-700 font-semibold">Enter items manually</button>
          </div>
        ) : !sheet.items.length ? (
          <div className="text-center py-14 px-4">
            <h2 className="text-base font-semibold text-teal-900">{categoryNames[category]}</h2>
            <p className="text-ios-gray-600 text-sm mt-1 mb-4">{term ? results.length ? 'Matches in other sections' : 'No matching items' : wishlistOnly ? 'No wishlist items in this section.' : 'No items in this section yet.'}</p>
            {term && sheets.filter(s => s.items.length).map(s => <button key={s.category} type="button"
              className="block w-full min-h-11 text-teal-800 text-sm font-semibold" onClick={() => openSheet(s.category)}>
              {categoryNames[s.category]} ({s.items.length})</button>)}
            {(term || wishlistOnly || editable) && <button type="button" onClick={() => term ? setQuery('') : wishlistOnly ? setWishlistOnly(false) : addRow()}
              className="bg-teal-600 text-white px-5 py-3 rounded-xl font-semibold min-h-[44px]">
              {term ? 'Clear search' : wishlistOnly ? 'Show all items' : 'Add First Item'}
            </button>}
          </div>
        ) : wide ? (
          <table aria-label={categoryNames[category]} className="w-full min-w-[1010px] table-fixed border-separate border-spacing-0 bg-white text-sm">
            <colgroup>
              <col className="w-14" /><col className="w-[17%]" /><col span={3} className="w-16" />
              <col className="w-11" /><col span={2} className="w-[13%]" /><col /><col className="w-[132px]" /><col className="w-20" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-teal-50 text-xs text-teal-900">
              <tr>{['#','Item','W','D','H','Wishlist','Origination Location','Destination Location','Comments','Tracking & photos','Actions'].map((label,i) =>
                <th key={label} scope="col" className={'py-3 px-2 border-b border-teal-100 ' + ([1,6,7,8].includes(i) ? 'text-left' : 'text-center')}>
                  {i === 5 ? <span className="flex justify-center"><span className="sr-only">Wishlist</span><HeartIcon filled className="w-4 h-4" /></span>
                    : i === 10 ? <span className="sr-only">Actions</span> : label}
                </th>)}</tr>
            </thead>
            <tbody>
              {sheet.items.map(row => (
                <tr key={row.id} className="even:bg-ios-gray-50 hover:bg-teal-50/50 focus-within:bg-teal-50/60">
                  {fields.slice(0,5).map(f => <td key={f} className={CELL}>{editor(row,f)}</td>)}
                  <td className={CELL}>{wishlist(row)}</td>
                  {fields.slice(5).map(f => <td key={f} className={CELL}>{editor(row,f)}</td>)}
                  <td className={CELL}>{track(row)}</td>
                  <td className={CELL}>{actions(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="space-y-2">
            {sheet.items.map(row => {
              const open = expanded === row.id;
              const dims = [row.width, row.depth, row.height].filter(Boolean).join(' × ');
              return <Card key={row.id} className="overflow-hidden">
                <div className="flex items-center gap-1 px-2">
                  <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? undefined : row.id)}
                    className="min-w-0 flex flex-1 gap-2 items-center text-left py-3 px-1">
                    <span className="w-9 shrink-0 text-center text-sm font-semibold text-teal-700 break-words">{row.itemNumber}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-teal-900 truncate">{row.item || 'Untitled item'}</span>
                      <span className="block text-xs text-ios-gray-600 truncate">
                        {[dims, row.originLocation, row.destinationLocation].filter(Boolean).join(' · ') || 'Tap to fill in'}
                      </span>
                    </span>
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8"
                      className={'w-4 h-4 text-ios-gray-500 ' + (open ? 'rotate-180' : '')}>
                      <path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <div className="w-11">{wishlist(row)}</div>
                </div>
                <div className="px-2 border-t border-ios-gray-100">{track(row)}</div>
                {open && <div className="grid grid-cols-3 gap-3 border-t border-ios-gray-200 p-3">
                  {fields.map(f => <label key={f} className={f === 'item' ? 'col-span-2' : fields.indexOf(f)>=5 ? 'col-span-3' : ''}>
                    <span className="block text-xs font-semibold text-ios-gray-600 mb-1">{f === 'depth' ? 'Depth / R' : fieldNames[f]}</span>
                    {editor(row,f)}
                  </label>)}
                  <div className="col-span-3 text-sm">{actions(row)}</div>
                </div>}
              </Card>;
            })}
          </div>
        )}
        {editable && !!sheet.items.length && <button type="button" onClick={addRow}
          className="mt-3 w-full min-h-[44px] rounded-xl border border-dashed border-teal-300 text-teal-700 font-semibold text-sm hover:bg-teal-50">+ Add Item</button>}
      </div>
      {compareOpen && <InventoryComparison project={activeProject} final={final} close={() => setCompareOpen(false)} edit={editCompared} />}
      {tracking && <InventoryTracking project={activeProject} row={tracking} version={version} close={() => setTrackingId(undefined)} />}
      {printOpen && <InventoryPrintSheet project={activeProject} rows={results} version={version} filtered={!!term || wishlistOnly} close={() => setPrintOpen(false)} />}
      {selected && <Sheet title={selected.item || 'Item ' + selected.itemNumber} close={() => setOptions(undefined)}>
        <p className="text-sm text-ios-gray-600">Move to another section</p>
        {sheets.filter(s => s.category !== category).map(dest => <button key={dest.category} type="button"
          onClick={() => moveRow(selected, dest)} className={OPTION}>{categoryNames[dest.category]}</button>)}
      </Sheet>}
      {sourceOpen && <FinalSourceSheet project={activeProject} close={() => setSourceOpen(false)} apply={startFinal} />}
      {selection && <SelectItemsSheet restore={selection === 'restore'} close={() => setSelection(undefined)}
        rows={selection === 'restore' ? removed : results}
        apply={ids => {
          if (selection === 'restore' && final) {
            saveFinal(restoreFinalRows(final, ids));
            setQuery('');
            openSheet(removed.find(r => ids.has(r.id))?.category ?? 'furniture');
            setWishlistOnly(false);
          } else setDeleting(ids);
          setSelection(undefined);
        }} />}
      {!!removing.length && <ConfirmSheet title={'Remove from ' + version + ' Inventory?'}
        message={'Remove ' + (removing.length === 1 ? removing[0].item || 'this item' : counts(removing.length)) + '? ' +
          (isFinal ? 'You can restore removed items. Initial Inventory and the floor plan stay unchanged.'
            : 'This permanently removes the selection from Initial only. Final Inventory and the floor plan stay unchanged.')}
        confirmLabel="Remove" onClose={() => setDeleting(undefined)} onConfirm={confirmRemove} />}
      {importOpen && <InventoryImportSheet version={version} category={category} existing={items} hasFinal={isFinal && !!final}
        close={() => setImportOpen(false)} apply={importRows} />}
      {exportOpen && <ExportSheet project={activeProject} version={version} sheets={sheets} current={sheet}
        wishlistOnly={wishlistOnly} close={() => setExportOpen(false)} />}
    </div>
  );
}

const CELL = 'border-b border-r border-ios-gray-200 p-0';
const OPTION = 'block min-h-[44px] w-full rounded-xl border border-ios-gray-200 px-4 py-2 text-left font-semibold hover:bg-ios-gray-50';

function TrashIcon() {
  return <svg aria-hidden="true" className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
    <path d="M3.5 6h17M9 6V3h6v3M5.5 6l1 14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7"/>
  </svg>;
}

function ExportSheet({ project, version, sheets, current, wishlistOnly, close }: {
  project: Project; version: InventoryVersion; sheets: InventorySheet[]; current: InventorySheet; wishlistOnly: boolean; close: () => void;
}) {
  const [all, setAll] = useState(true);
  const filledOnly = wishlistOnly || version === 'Final';
  const scope = (all ? sheets : [current]).filter(s => !filledOnly || s.items.length);
  const count = scope.reduce((n,s) => n + s.items.length, 0);
  function save(build: typeof inventoryToPdf) {
    const { blob, filename } = build(project, scope, wishlistOnly, version);
    downloadBlob(blob, filename);
    close();
  }
  return <Sheet title={'Export ' + version + ' Inventory'} close={close}>
    <label className="block font-semibold">Sections
      <select className="mt-1 w-full min-h-[44px] rounded-lg bg-ios-gray-100 px-3 text-base" value={all ? 'all' : 'current'} onChange={e => setAll(e.target.value === 'all')}>
        <option value="all">All sections</option>
        <option value="current" disabled={filledOnly && !current.items.length}>{categoryNames[current.category]} only</option>
      </select>
    </label>
    <p className="text-ios-gray-600 py-1">{count ? counts(count) : 'Blank inventory'}{wishlistOnly && ' · Wishlist only'}</p>
    <button type="button" disabled={!scope.length} className={OPTION} onClick={() => save(inventoryToPdf)}>PDF <span className="font-normal text-ios-gray-600"> · Printable sheets</span></button>
    <button type="button" disabled={!scope.length} className={OPTION} onClick={() => save(inventoryToXlsx)}>Excel <span className="font-normal text-ios-gray-600"> · One tab per section</span></button>
  </Sheet>;
}

function HeartIcon({ filled, className = '' }: { filled: boolean; className?: string }) {
  return filled ? (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className={className}>
      <path d="M9.653 16.915l-.005-.003-.019-.01a20.759 20.759 0 01-1.162-.682 22.045 22.045 0 01-2.582-1.9C4.045 12.733 2 10.352 2 7.5a4.5 4.5 0 018-2.828A4.5 4.5 0 0118 7.5c0 2.852-2.044 5.233-3.885 6.82a22.049 22.049 0 01-3.744 2.582l-.019.01-.005.003h-.002a.739.739 0 01-.69.001l-.002-.001z" />
    </svg>
  ) : (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
    </svg>
  );
}
