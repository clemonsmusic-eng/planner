import { useState } from 'react';
import { Sheet, counts } from './InventorySheets';
import { DISPOSITIONS,type Project,type InventoryItem,type InventoryVersion } from '../types';
import { downloadBlob } from '../lib/inventoryExport';
import { labelsPdf,roomPdf } from '../lib/inventoryPrint';
import { roomGroups } from '../lib/inventoryTracking';

const field = 'block w-full rounded-lg border border-ios-gray-300 bg-white text-base font-normal min-h-11 mt-1 px-2';
const option = 'w-full min-h-11 rounded-lg text-left px-3 font-semibold bg-teal-50 text-teal-800 disabled:opacity-50';

export function InventoryPrintSheet({ project, rows, version, filtered, close }: {
  project:Project; rows:InventoryItem[]; version:InventoryVersion; filtered:boolean; close:()=>void;
}) {
  const [disposition,setDisposition] = useState('');
  const [room,setRoom] = useState('');
  const [grouping,setGrouping] = useState<'Packing'|'Placement'>('Packing');
  const [error,setError] = useState('');
  const available = rows.filter(row => !disposition || (row.disposition || 'Undecided') === disposition);
  const rooms = roomGroups(available,grouping);
  const selection = room ? rooms.find(r => r.name === room)?.items ?? [] : available;
  const placement = selection.filter(r => !r.disposition || r.disposition === 'Moving');
  function save(kind:'Packing'|'Placement'|'Labels') {
    try {
      const pdf = kind === 'Labels' ? labelsPdf(project,selection,window.location.href) :
        roomPdf(project,kind === 'Packing' ? selection : placement,version,kind);
      downloadBlob(pdf,version + '-' + kind + '.pdf');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not make this PDF.'); }
  }
  return <Sheet title={'Print ' + version + ' Inventory'} close={close}>
    <p className="text-sm">{filtered ? 'Using the ' + counts(rows.length) + ' that match your filters across all sections.' : 'Choose items across all four sections to download printable PDFs.'}</p>
    <label className="block font-semibold">Disposition
      <select className={field} value={disposition} onChange={e => { setDisposition(e.target.value); setRoom(''); }}>
        <option value="">All dispositions</option>
        {[...DISPOSITIONS,'Undecided'].map(d => <option key={d}>{d}</option>)}
      </select>
    </label>
    <div className="grid grid-cols-2 gap-2">
      <label className="min-w-0 font-semibold">Filter by
        <select className={field} value={grouping}
          onChange={e => { setGrouping(e.target.value === 'Packing' ? 'Packing' : 'Placement'); setRoom(''); }}>
          <option value="Packing">Origin</option><option value="Placement">Destination</option>
        </select>
      </label>
      <label className="min-w-0 font-semibold">Room
        <select className={field} value={room} onChange={e => setRoom(e.target.value)}>
          <option value="">All rooms</option>
          {rooms.map(r => <option key={r.name}>{r.name}</option>)}
        </select>
      </label>
    </div>
    {error && <p role="alert" className="text-rose-700">{error}</p>}
    <p className="text-xs text-ios-gray-600 pt-2">Packing sheets group items by origin. Placement sheets show moving and undecided items by destination.</p>
    <button type="button" className={option} disabled={!selection.length} onClick={() => save('Packing')}>Packing sheets · {counts(selection.length)}</button>
    <button type="button" className={option} disabled={!placement.length} onClick={() => save('Placement')}>Placement sheets · {counts(placement.length)}</button>
    <button type="button" className={option} disabled={!selection.length} onClick={() => save('Labels')}>QR labels · {counts(selection.length)}</button>
    <p className="text-xs text-ios-gray-600">Ten cut-apart labels per US Letter page. Scan with a phone camera to open the saved item. The latest Final version takes priority.</p>
  </Sheet>;
}
