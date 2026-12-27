import { useMemo, useRef, useState } from 'react';
import { counts, Sheet } from './InventorySheets';
import { ConfirmSheet } from './ConfirmSheet';
import { categoryNames, prepareInventory } from '../lib/projectInventory';
import { existingMatches, numberImportedRows, type InventoryImport } from '../lib/inventoryImport/rows';
import { INVENTORY_CATEGORIES, type InventoryCategory, type InventoryItem, type InventoryVersion } from '../types';

interface Props {
  version: InventoryVersion;
  category: InventoryCategory;
  existing: InventoryItem[];
  hasFinal: boolean;
  close: () => void;
  apply: (rows: InventoryItem[], replace: boolean) => void;
}

async function readFile(file: File): Promise<InventoryImport> {
  if (!file.size) throw new Error('That file is empty. Choose a filled inventory file.');
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    const { readInventoryPdf } = await import('../lib/inventoryImport/pdf');
    return readInventoryPdf(file);
  }
  if (/\.xlsx?$/i.test(file.name)) {
    const { readExcelInventory } = await import('../lib/inventoryImport/excel');
    return readExcelInventory(new Uint8Array(await file.arrayBuffer()));
  }
  throw new Error('Choose an Excel workbook (.xlsx or .xls) or PDF.');
}

export function InventoryImportSheet(props: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<InventoryImport>();
  async function choose(file: File) {
    setFileName(file.name);
    setReading(true);
    setError('');
    setResult(undefined);
    try {
      setResult(await readFile(file));
    } catch (e) {
      const detail = e instanceof Error ? e.message : '';
      if (/password|encrypted/i.test(detail)) setError('Save a copy without password protection and try again.');
      else if (/fetch|network|importing a module/i.test(detail)) setError('The file reader couldn’t load. Reconnect and try again.');
      else if (/^(No readable|No inventory|This file|Choose an Excel|That file)/.test(detail)) setError(detail);
      else setError('The file couldn’t be read. Check that it opens, then save a new copy as Excel or PDF.');
    } finally {
      setReading(false);
    }
  }
  return <Sheet title={'Import to ' + props.version + ' Inventory'} close={props.close} wide={!!result}>
    <input ref={input} type="file" className="hidden" aria-label="Inventory file"
      accept=".xlsx,.xls,.pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/pdf"
      onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void choose(file);
      }} />
    {!result && !reading && <p className="text-sm text-ios-gray-600 pb-2">
      Choose an Excel workbook (.xlsx or .xls) or a PDF with selectable text. Include an Item or Name column.
      You can review the rows before saving.
    </p>}
    <div className="flex items-center gap-2">
      {!!fileName && <span className="truncate flex-1 text-sm text-ios-gray-600" title={fileName}>{fileName}</span>}
      <button type="button" disabled={reading} onClick={() => input.current?.click()}
        className={'font-semibold rounded-xl min-h-11 px-3 ' + (fileName ? 'text-teal-700 bg-teal-50' : 'w-full bg-teal-600 text-white')}>
        {fileName ? 'Change file' : 'Choose Excel or PDF'}
      </button>
    </div>
    {error && <p role="alert" className="p-3 rounded-lg bg-amber-50 text-amber-900">{error}</p>}
    {reading && <p role="status" className="py-4 text-center">Reading inventory…</p>}
    {result && <ImportReview {...props} result={result} />}
  </Sheet>;
}

function ImportReview({ result, version, category, existing, hasFinal, apply }: Props & { result: InventoryImport }) {
  const [fallback, setFallback] = useState(category);
  const [replace, setReplace] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [choices, setChoices] = useState(new Map<string, boolean>());
  const rows = useMemo(() => result.rows.map(r => ({ ...r, category: r.category ?? fallback })), [result.rows, fallback]);
  const matches = useMemo(() => existingMatches(rows, existing), [rows, existing]);
  const selected = (r: InventoryItem) => choices.get(r.id) ?? (replace || !matches.has(r.id));
  const included = rows.filter(selected);
  const selectedRows = numberImportedRows(included, replace ? [] : existing);
  const preview = new Map(selectedRows.map(r => [r.id, r]));
  const label = (r: InventoryItem) => JSON.stringify([r.category, r.itemNumber]);
  const used = new Set(prepareInventory(replace ? [] : existing).numbered.map(label));
  const conflicts = new Set<string>();
  for (const r of selectedRows) {
    if (r.itemNumber && used.has(label(r))) conflicts.add(r.id);
    used.add(label(r));
  }
  const all = rows.length === included.length;
  const hasCurrent = existing.length > 0 || hasFinal;

  function changeMode(replacing: boolean) {
    setReplace(replacing);
    setChoices(new Map());
  }

  return <>
    {result.warnings.length > 0 && <p className="bg-amber-50 p-2 rounded-lg text-amber-900 text-xs max-h-16 overflow-y-auto">
      {result.warnings.join(' ')}
    </p>}
    {result.rows.some(r => !r.category) && <label className="flex items-center justify-between gap-2 text-xs font-semibold">
      Items without a section
      <select className="rounded-lg min-h-10 bg-ios-gray-100 px-2" value={fallback}
        onChange={e => { setFallback(e.target.value as InventoryCategory); setChoices(new Map()); }}>
        {INVENTORY_CATEGORIES.map(c => <option key={c} value={c}>{categoryNames[c]}</option>)}
      </select>
    </label>}
    {hasCurrent && <div role="group" aria-label="Import mode" className="flex gap-1 p-1 bg-ios-gray-100 rounded-xl">
      {['Add items', 'Replace inventory'].map((label, i) =>
        <button type="button" key={label} onClick={() => changeMode(!!i)} aria-pressed={replace === !!i}
          className={'flex-1 rounded-lg text-xs sm:text-sm font-semibold min-h-10 ' +
            (replace === !!i ? 'bg-white shadow-sm text-teal-800' : 'text-ios-gray-600')}>{label}</button>)}
    </div>}
    {replace ? <p className="text-xs text-amber-900">This replaces {counts(existing.length)} across all four sections of {version}.</p>
      : matches.size > 0 && <p className="text-xs text-ios-gray-600">{matches.size} already in {version}. Matching rows start unchecked.</p>}
    <div className="flex items-center justify-between text-xs text-teal-800 font-semibold">
      <span>{included.length} of {rows.length} selected</span>
      <button type="button" className="min-h-9 px-2" onClick={() => setChoices(new Map(rows.map(r => [r.id, !all])))}>
        {all ? 'Deselect all' : 'Select all'}
      </button>
    </div>
    <div className="max-h-[36dvh] overflow-y-auto overscroll-contain border border-ios-gray-200 rounded-xl">
      {INVENTORY_CATEGORIES.map(c => {
        const group = rows.filter(r => r.category === c);
        if (!group.length) return null;
        return <div key={c}>
          <h3 className="sticky top-0 bg-teal-50 text-xs font-bold py-1.5 px-3">{categoryNames[c]} · {group.length}</h3>
          {group.map(original => {
            const row = preview.get(original.id) ?? original;
            const dimensions = [row.width, row.depth, row.height];
            return <label key={row.id} className="flex gap-3 items-start py-2 px-3 border-t border-ios-gray-100 cursor-pointer hover:bg-ios-gray-50">
              <input type="checkbox" className="mt-0.5 w-5 h-5 shrink-0 accent-teal-700" checked={selected(row)}
                onChange={e => setChoices(new Map(choices).set(row.id, e.target.checked))} />
              <span className="min-w-0 flex-1 break-words">
                <span className="font-semibold">
                  {row.itemNumber && <span className="text-teal-600 mr-2">{row.itemNumber}</span>}{row.item}
                  {row.wishlist && <span aria-label="Wishlist" className="ml-2 text-teal-600">♥</span>}
                </span>
                {!replace && matches.has(row.id) && <span className="text-xs text-ios-gray-600 ml-2">Already in {version}</span>}
                {conflicts.has(row.id) && <span className="text-xs text-amber-800 ml-2">Number already in use</span>}
                {dimensions.some(Boolean) && <span className="block text-xs text-ios-gray-600">W × D × H · {dimensions.map(d => d || '—').join(' × ')}</span>}
                {(row.originLocation || row.destinationLocation) && <span className="block text-xs text-ios-gray-600">
                  {row.originLocation || '—'} → {row.destinationLocation || '—'}
                </span>}
                {row.comments && <span className="block text-xs text-ios-gray-600">{row.comments}</span>}
              </span>
            </label>;
          })}
        </div>;
      })}
    </div>
    <button type="button" disabled={!included.length}
      onClick={() => replace ? setConfirm(true) : apply(selectedRows, false)}
      className="w-full min-h-11 bg-teal-600 text-white rounded-xl font-semibold disabled:opacity-40">
      {replace ? 'Review replacement' : 'Import ' + counts(included.length)}
    </button>
    {confirm && <ConfirmSheet title={'Replace ' + version + ' Inventory?'}
      message={'Replace ' + counts(existing.length) + ' with ' + counts(included.length) + '? ' +
        (hasFinal ? 'This also resets Final’s exclusions and plan link. Initial and the floor plan files stay unchanged.' : 'The other inventory and all files stay unchanged.')}
      confirmLabel={'Replace ' + version + ' Inventory'} onClose={() => setConfirm(false)}
      onConfirm={() => { if (included.length) apply(selectedRows, true); }} />}
  </>;
}
