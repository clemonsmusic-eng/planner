import { useState } from 'react';
import { useApp } from '../store/AppContext';
import { Card } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { ProjectDocHeader, NoProjectState } from '../components/ProjectDocHeader';
import { normalizeDocuments } from '../lib/documents';
import { useIsWideLayout } from '../lib/useMediaQuery';
import { categoryNames, emptyInventoryItem, moveInventoryItem, prepareInventory, type InventorySheet } from '../lib/projectInventory';
import { downloadBlob, inventoryToPdf, inventoryToXlsx } from '../lib/inventoryExport';
import type { InventoryCategory, InventoryItem, Project } from '../types';

type Row = InventorySheet['items'][number];
const counts = (n: number) => n + (n === 1 ? ' item' : ' items');
const fieldNames = {
  itemNumber: 'Item number', item: 'Item', width: 'Width', depth: 'Depth', height: 'Height',
  originLocation: 'Origination Location', destinationLocation: 'Destination Location', comments: 'Comments',
};
type Field = keyof typeof fieldNames;
const fields = Object.keys(fieldNames) as Field[];

export function ProjectInventoryPage() {
  const { state, activeProject, updateDocuments } = useApp();
  const wide = useIsWideLayout();
  const [category, setCategory] = useState<InventoryCategory>('furniture');
  const [expanded, setExpanded] = useState<string>();
  const [wishlistOnly, setWishlistOnly] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [options, setOptions] = useState<string>();
  const [deleting, setDeleting] = useState<string>();
  if (!activeProject) {
    return <NoProjectState title="Project Inventory" message="Pick a project to see its inventory." />;
  }

  const projectId = activeProject.id;
  const locations = state.lists.find(l => l.id === 'locations')?.items ?? [];
  const items = normalizeDocuments(activeProject.documents).furniture;
  const { sheets } = prepareInventory(items, wishlistOnly);
  const sheet = sheets.find(s => s.category === category)!;
  const selected = sheet.items.find(r => r.id === options);
  const removing = sheet.items.find(r => r.id === deleting);
  const wishlistCount = items.filter(i => i.wishlist).length;

  function change(fn: (rows: InventoryItem[]) => InventoryItem[]) {
    updateDocuments(projectId, docs => {
      // Pin legacy numbers on the first edit so changing one label cannot shift the others.
      const rows = docs.furniture.some(r => r.itemNumber == null) ? prepareInventory(docs.furniture).numbered : docs.furniture;
      return { ...docs, furniture: fn(rows) };
    });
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
      value: row[field],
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
    <button type="button" onClick={() => patch(row.id, { wishlist: !row.wishlist })}
      aria-pressed={row.wishlist} aria-label={(row.wishlist ? 'Remove from wishlist' : 'Add to wishlist') + ' · ' + (row.item || row.itemNumber)}
      className="flex h-11 w-full min-w-10 items-center justify-center text-teal-700 hover:bg-teal-50 rounded-lg">
      <HeartIcon filled={row.wishlist} className={'w-5 h-5 ' + (row.wishlist ? '' : 'text-ios-gray-400')} />
    </button>
  );
  const actions = (row: Row) => (
    <button type="button" className="min-h-[44px] w-full font-semibold text-teal-700 rounded-lg hover:bg-teal-50"
      onClick={() => setOptions(row.id)} aria-label={'Options for ' + (row.item || row.itemNumber)}>
      {wide ? '•••' : 'Move or delete item'}
    </button>
  );

  return (
    <div className="flex flex-col h-full">
      <ProjectDocHeader title="Project Inventory" subtitle={counts(items.length) + (wishlistCount ? ' · ' + wishlistCount + ' on wishlist' : '')} />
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
      <div className="px-3 sm:px-4 py-2 bg-white flex items-center gap-2 border-b border-ios-gray-200 text-xs sm:text-sm font-semibold">
        <button type="button" onClick={() => setWishlistOnly(v => !v)} aria-pressed={wishlistOnly}
          className={'p-2 sm:px-3 min-h-10 rounded-lg flex items-center gap-1.5 ' +
            (wishlistOnly ? 'bg-teal-600 text-white' : 'bg-ios-gray-100 text-ios-gray-600 hover:bg-ios-gray-200')}>
          <HeartIcon filled={wishlistOnly} className="w-4 h-4" /> Wishlist
        </button>
        <button type="button" onClick={() => setExportOpen(true)} disabled={wishlistOnly && !wishlistCount}
          className="ml-auto min-h-10 px-3 rounded-lg bg-ios-gray-100 text-teal-800 hover:bg-ios-gray-200 disabled:opacity-40">Export</button>
        <button type="button" onClick={addRow} className="min-h-10 px-3 rounded-lg bg-teal-600 text-white hover:bg-teal-700">+ Add Item</button>
      </div>
      <datalist id="inventory-locations">{locations.map(loc => <option key={loc} value={loc} />)}</datalist>
      <div key={category} className="flex-1 min-h-0 overflow-auto p-3 lg:px-4 lg:pt-0">
        {!sheet.items.length ? (
          <div className="text-center py-14 px-4">
            <h2 className="text-base font-semibold text-teal-900">{categoryNames[category]}</h2>
            <p className="text-ios-gray-600 text-sm mt-1 mb-4">{wishlistOnly ? 'No wishlist items in this section.' : 'No items in this section yet.'}</p>
            <button type="button" onClick={() => wishlistOnly ? setWishlistOnly(false) : addRow()}
              className="bg-teal-600 text-white px-5 py-3 rounded-xl font-semibold min-h-[44px]">
              {wishlistOnly ? 'Show all items' : 'Add First Item'}
            </button>
          </div>
        ) : wide ? (
          <table aria-label={categoryNames[category]} className="w-full min-w-[890px] table-fixed border-separate border-spacing-0 bg-white text-sm">
            <colgroup>
              <col className="w-14" /><col className="w-[19%]" /><col span={3} className="w-16" />
              <col className="w-11" /><col span={2} className="w-[15%]" /><col /><col className="w-10" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-teal-50 text-xs text-teal-900">
              <tr>{['#','Item','W','D','H','Wishlist','Origination Location','Destination Location','Comments','Actions'].map((label,i) =>
                <th key={label} scope="col" className={'py-3 px-2 border-b border-teal-100 ' + ([1,6,7,8].includes(i) ? 'text-left' : 'text-center')}>
                  {i === 5 ? <span className="flex justify-center"><span className="sr-only">Wishlist</span><HeartIcon filled className="w-4 h-4" /></span>
                    : i === 9 ? <span className="sr-only">Actions</span> : label}
                </th>)}</tr>
            </thead>
            <tbody>
              {sheet.items.map(row => (
                <tr key={row.id} className="even:bg-ios-gray-50 hover:bg-teal-50/50 focus-within:bg-teal-50/60">
                  {fields.slice(0,5).map(f => <td key={f} className={CELL}>{editor(row,f)}</td>)}
                  <td className={CELL}>{wishlist(row)}</td>
                  {fields.slice(5).map(f => <td key={f} className={CELL}>{editor(row,f)}</td>)}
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
        {!!sheet.items.length && <button type="button" onClick={addRow}
          className="mt-3 w-full min-h-[44px] rounded-xl border border-dashed border-teal-300 text-teal-700 font-semibold text-sm hover:bg-teal-50">+ Add Item</button>}
      </div>
      {selected && <Sheet title={selected.item || 'Item ' + selected.itemNumber} close={() => setOptions(undefined)}>
        <p className="text-sm text-ios-gray-600">Move to another section</p>
        {sheets.filter(s => s.category !== category).map(dest => <button key={dest.category} type="button"
          onClick={() => moveRow(selected, dest)} className={OPTION}>{categoryNames[dest.category]}</button>)}
        <button type="button" onClick={() => { setOptions(undefined); setDeleting(selected.id); }}
          className={OPTION + ' text-red-600'}>Delete Item</button>
      </Sheet>}
      {removing && <ConfirmSheet title="Delete item" message={'Delete ' + (removing.item || 'this item') + ' from ' + categoryNames[category] + '?'}
        confirmLabel="Delete" onClose={() => setDeleting(undefined)} onConfirm={() => {
          change(rows => rows.filter(r => r.id !== removing.id));
          setDeleting(undefined);
          setExpanded(undefined);
        }} />}
      {exportOpen && <ExportSheet project={activeProject} sheets={sheets} current={sheet}
        wishlistOnly={wishlistOnly} close={() => setExportOpen(false)} />}
    </div>
  );
}

const CELL = 'border-b border-r border-ios-gray-200 p-0';
const OPTION = 'block min-h-[44px] w-full rounded-xl border border-ios-gray-200 px-4 py-2 text-left font-semibold hover:bg-ios-gray-50';

function Sheet({ title, children, close }: { title: string; children: React.ReactNode; close: () => void }) {
  return <div className="fixed inset-0 z-[60] flex flex-col bg-black/40" onClick={close}>
    <div role="dialog" aria-label={title} aria-modal="true" onClick={e => e.stopPropagation()}
      onKeyDown={e => { if (e.key === 'Escape') close(); }}
      className="relative mt-auto sm:m-auto sm:max-w-md sm:w-full bg-white rounded-t-3xl sm:rounded-3xl p-5 pb-[calc(env(safe-area-inset-bottom)+20px)] max-h-full overflow-y-auto space-y-2 text-sm text-teal-900">
      <h2 className="text-lg font-bold mb-3 break-words">{title}</h2>
      {children}
      <button type="button" autoFocus onClick={close} className="w-full min-h-[44px] font-semibold text-ios-gray-600">Cancel</button>
    </div>
  </div>;
}

function ExportSheet({ project, sheets, current, wishlistOnly, close }: {
  project: Project; sheets: InventorySheet[]; current: InventorySheet; wishlistOnly: boolean; close: () => void;
}) {
  const [all, setAll] = useState(true);
  const scope = (all ? sheets : [current]).filter(s => !wishlistOnly || s.items.length);
  const count = scope.reduce((n,s) => n + s.items.length, 0);
  function save(build: typeof inventoryToPdf) {
    const { blob, filename } = build(project, scope, wishlistOnly);
    downloadBlob(blob, filename);
    close();
  }
  return <Sheet title="Export Project Inventory" close={close}>
    <label className="block font-semibold">Sections
      <select className="mt-1 w-full min-h-[44px] rounded-lg bg-ios-gray-100 px-3 text-base" value={all ? 'all' : 'current'} onChange={e => setAll(e.target.value === 'all')}>
        <option value="all">All sections</option>
        <option value="current" disabled={wishlistOnly && !current.items.length}>{categoryNames[current.category]} only</option>
      </select>
    </label>
    <p className="text-ios-gray-600 py-1">{count ? counts(count) : 'Blank inventory'}{wishlistOnly && ' · Wishlist only'}</p>
    <button type="button" className={OPTION} onClick={() => save(inventoryToPdf)}>PDF <span className="font-normal text-ios-gray-600"> · Printable sheets</span></button>
    <button type="button" className={OPTION} onClick={() => save(inventoryToXlsx)}>Excel <span className="font-normal text-ios-gray-600"> · One tab per section</span></button>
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
