import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DISPOSITIONS, TRACKING_STATES, type InventoryItem, type InventoryVersion, type Project, type ProjectFile } from '../types';
import { useApp, useBeforeUnload } from '../store/AppContext';
import { getFileUrl, putFile, deleteFile } from '../lib/fileStore';
import { changeTracking, inventoryNumber, physicalId, unassignedPhotos, type ItemUpdate } from '../lib/inventoryTracking';
import { downloadBlob } from '../lib/inventoryExport';
import { labelsPdf } from '../lib/inventoryPrint';
import { normalizeDocuments } from '../lib/documents';
import { can } from '../lib/access';

const action = 'min-h-11 rounded-xl text-sm font-semibold px-3 bg-teal-50 text-teal-800 hover:bg-teal-100 disabled:opacity-50';
const field = 'bg-white rounded-lg border border-ios-gray-300 p-2 text-base min-h-11 block w-full min-w-0 font-normal mt-1';

function Photo({ file, projectId, open }: { file: ProjectFile; projectId: string; open?: () => void }) {
  const [url,setUrl] = useState<string|null>();
  useEffect(() => {
    let active = true;
    let current: string | null = null;
    getFileUrl(file.id,projectId).then(value => {
      if (active) { current=value; setUrl(value); }
      else if (value) URL.revokeObjectURL(value);
    }).catch(() => { if (active) setUrl(null); });
    return () => { active=false; if (current) URL.revokeObjectURL(current); };
  },[file.id,projectId]);
  const image = url ? <img src={url} onError={() => setUrl(null)} alt={file.name} className={open ? 'aspect-square object-cover w-full' : 'object-contain max-h-[65dvh] mx-auto'} /> :
    <span className="p-2 text-xs">{url === null ? 'Photo unavailable' : 'Loading…'}</span>;
  return open ? <button type="button" onClick={open} aria-label={'View ' + file.name}
    className="overflow-hidden rounded-xl aspect-square bg-ios-gray-100">{image}</button> : image;
}

/** Item photos live in the existing Inventory photo folder. Relinking is
 * independent of the inventory version, so the two sheets share one blob. */
export function InventoryTracking({ project, row, version, close }: {
  project: Project; row: InventoryItem; version: InventoryVersion; close: () => void;
}) {
  const { state, updateDocuments, canEditProject } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [preview,setPreview] = useState('');
  const [browse,setBrowse] = useState(false);
  const editable = can(state.access.level,'editDocuments') && canEditProject(project);
  const latest = useRef({updateDocuments,editable});
  const key = physicalId(row);
  const code = inventoryNumber(project.id,row);
  const docs = normalizeDocuments(project.documents);
  const all = docs.photos.Inventory ?? [];
  const files = all.filter(f => f.inventoryItemId === key);
  const loose = unassignedPhotos(docs);
  const selected = files.find(f => f.id === preview);
  useBeforeUnload(busy);
  useLayoutEffect(() => { latest.current = {updateDocuments,editable}; });
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  },[]);
  function patch(update: ItemUpdate) {
    if (editable) updateDocuments(project.id,docs => changeTracking(docs,version,row.id,update));
  }
  function changePhotos(fn: (previous:ProjectFile[]) => ProjectFile[]) {
    if (!dialog.current?.open || !latest.current.editable) throw new Error('Item is no longer editable.');
    latest.current.updateDocuments(project.id,docs => ({
      ...docs, photos:{ ...docs.photos, Inventory:fn(docs.photos.Inventory ?? []) },
    }));
  }
  async function add(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    input.value='';
    if (!editable || busy || !picked.length) return;
    if (picked.some(f => !f.type.startsWith('image/') || f.type === 'image/svg+xml')) {
      setError('Choose a photo from your camera or library.');
      return;
    }
    setError('');
    setBusy(true);
    const added: ProjectFile[] = [];
    try {
      for (const file of picked) {
        const id = 'f-' + crypto.randomUUID();
        await putFile(id,file,project.id);
        added.push({id, inventoryItemId:key, name:file.name, type:file.type, size:file.size, addedAt:new Date().toISOString()});
      }
      changePhotos(previous => [...previous,...added]);
    } catch {
      for (const f of added) await deleteFile(f.id,project.id,true);
      setError('Could not save photos. Check device storage and try again.');
    } finally { setBusy(false); }
  }
  function back() {
    if (selected) setPreview('');
    else if (browse) setBrowse(false);
    else if (!busy) close();
  }
  return (
    <dialog ref={dialog} aria-labelledby="item-track-title" onCancel={event => { event.preventDefault(); back(); }}
      className="p-0 w-[min(96vw,525px)] max-w-none max-h-[94dvh] rounded-2xl text-teal-950 backdrop:bg-black/40">
      <div className="flex flex-col max-h-[94dvh] text-sm [overflow-wrap:anywhere]">
        <header className="border-b border-ios-gray-200 flex items-center gap-2 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-teal-700">{project.inputs.clientName || project.inputs.projectName} · {version}</p>
            <h2 id="item-track-title" className="font-semibold text-lg">{row.item || 'Untitled item'}</h2>
            <p className="font-mono tabular-nums text-xs text-ios-gray-600">ID {code}</p>
          </div>
          <button type="button" className={action} onClick={back} disabled={busy}>{selected || browse ? 'Back' : 'Done'}</button>
        </header>
        <div className="p-4 space-y-4 overflow-auto overscroll-contain pb-[calc(env(safe-area-inset-bottom)+16px)]">
          {error && <p role="alert" className="bg-amber-50 text-amber-900 p-3 rounded-xl">{error}</p>}
          {selected ? <>
            <Photo key={selected.id} file={selected} projectId={project.id} />
            {editable && <button type="button" className={action} onClick={() => {
              changePhotos(previous => previous.map(f => f.id === selected.id ? {...f, inventoryItemId:undefined} : f));
              setPreview('');
            }}>Unlink photo</button>}
            <p className="text-xs text-ios-gray-600">Unlinked photos stay in Photos → Inventory.</p>
          </> : browse ? <>
            <p>Choose a project photo to link to this item.</p>
            <div className="grid grid-cols-3 gap-2">
              {loose.map(file => <Photo key={file.id} file={file} projectId={project.id} open={() => {
                changePhotos(previous => previous.map(f => f.id === file.id && f.inventoryItemId === file.inventoryItemId ? {...f,inventoryItemId:key} : f));
                setBrowse(false);
              }} />)}
            </div>
          </> : <>
            {version === 'Initial' && docs.finalInventory &&
              !docs.finalInventory.items.some(item => physicalId(item) === key) &&
              <p className="bg-amber-50 text-amber-900 rounded-xl p-3">This item is missing from Final Inventory. Check with the project manager before packing it.</p>}
            <div className="bg-teal-50 rounded-xl p-3">
              <p className="text-teal-900 font-semibold">{row.originLocation || 'No origin room'} → {row.destinationLocation || 'No destination room'}</p>
              {row.comments && <p className="text-sm mt-1 whitespace-pre-wrap">{row.comments}</p>}
            </div>
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
              <label className="font-semibold">Disposition
                <select className={field} disabled={!editable} value={row.disposition ?? ''}
                  onChange={e => patch({disposition:e.target.value as InventoryItem['disposition'] || undefined})}>
                  <option value="">Undecided</option>
                  {DISPOSITIONS.map(d => <option key={d}>{d}</option>)}
                </select>
              </label>
              <label className="font-semibold">Move status
                <select className={field} disabled={!editable} value={row.trackingStatus ?? ''} onChange={e => {
                  const status=e.target.value as InventoryItem['trackingStatus'] || undefined;
                  patch({trackingStatus:status, trackedAt:status ? new Date().toISOString() : undefined});
                }}>
                  <option value="">Not started</option>
                  {TRACKING_STATES.map(d => <option key={d}>{d}</option>)}
                </select>
              </label>
            </div>
            <p className="text-xs text-ios-gray-600">
              {row.trackedAt && 'Updated ' + new Date(row.trackedAt).toLocaleString() + '. '}
              {editable ? 'Changes save to ' + version + ' Inventory. Photos follow the item across versions.' : 'View only'}
            </p>
            <section className="border-y border-ios-gray-200 py-3 space-y-3">
              <h3 className="font-semibold">Item photos ({files.length})</h3>
              {!!files.length && <div className="grid grid-cols-3 gap-2">
                {files.map(file => <Photo key={file.id} file={file} projectId={project.id} open={() => setPreview(file.id)} />)}
              </div>}
              {editable && <div className="flex gap-2 flex-wrap">
                <input hidden type="file" accept="image/*" capture="environment" ref={camera} onChange={e => void add(e.target)} />
                <input hidden type="file" accept="image/*" multiple ref={gallery} onChange={e => void add(e.target)} />
                <button type="button" disabled={busy} className={action} onClick={() => camera.current?.click()}>Take photo</button>
                <button type="button" disabled={busy} className={action} onClick={() => gallery.current?.click()}>Choose photos</button>
                {!!loose.length && <button type="button" disabled={busy} className={action} onClick={() => setBrowse(true)}>Link existing</button>}
              </div>}
              {busy && <p role="status">Saving photos…</p>}
            </section>
            <button type="button" className={action} onClick={() => {
              downloadBlob(labelsPdf(project,[row],window.location.href),'Item-' + code + '.pdf');
            }}>Download QR label</button>
          </>}
        </div>
      </div>
    </dialog>
  );
}
