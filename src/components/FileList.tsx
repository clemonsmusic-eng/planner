import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { isRemoteEnabled } from '../lib/supabase';
import { Card } from './Card';
import { ConfirmSheet } from './ConfirmSheet';
import { deleteFile, getFile, getFileUrl, putFile } from '../lib/fileStore';
import { formatFileSize } from '../lib/documents';
import { floorPlanUploadType, isNativePlan as isSweetHome } from '../lib/floorPlanFiles';
import type { ProjectFile } from '../types';

const loadViewer = () => import('./SweetHomePreview').catch(() => ({
  default: () => (
    <p role="alert" className="text-center text-sm text-white px-4">
      The floor plan viewer couldn't load. Reopen the planner while online to try again.
    </p>
  ),
}));
const SweetHomePreview = lazy(loadViewer);

/**
 * Upload / list / preview / delete for one folder of attachments.
 *
 * Files are held as Blobs in IndexedDB; only the metadata passed in and out of
 * here reaches localStorage with the project. Object URLs are created lazily
 * for whatever is on screen and revoked when this unmounts.
 */
export function FileList({
  files,
  projectId,
  kind,
  emptyLabel,
  addLabel,
  onAdd,
  onRemove,
}: {
  files: ProjectFile[];
  /**
   * The job these belong to. Files are stored under it, which is what lets a
   * device that never had the bytes fetch them, and what the storage rules
   * read to decide who may add or remove one.
   */
  projectId: string;
  kind: 'photo' | 'floorPlan';
  emptyLabel: string;
  addLabel: string;
  onAdd: (added: ProjectFile[]) => void;
  onRemove: (id: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ProjectFile | null>(null);
  const [preview, setPreview] = useState<ProjectFile | null>(null);
  const [content, setContent] = useState<{ blob: Blob; url: string } | null>(null);

  // Load the viewer on entry to Floor Plans, before the device loses signal.
  useEffect(() => {
    if (kind === 'floorPlan') void loadViewer();
  }, [kind]);

  useEffect(() => {
    if (!preview) return;
    let live = true;
    let url: string | undefined;
    getFile(preview.id, projectId).then(blob => {
      if (!live) return;
      if (!blob) throw new Error();
      url = URL.createObjectURL(blob);
      setContent({ blob, url });
    }).catch(() => {
      if (!live) return;
      setError('That file could not be fetched. It may still be on the device it was added to, or you may be offline.');
      setPreview(null);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [preview, projectId]);

  const isImages = kind === 'photo';

  async function handleFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setBusy(true);
    setError(null);
    const added: ProjectFile[] = [];
    const unsupported: string[] = [];
    try {
      for (const file of Array.from(list)) {
        const type = isImages ? file.type : floorPlanUploadType(file);
        if (type === undefined) {
          unsupported.push(file.name);
          continue;
        }
        const id = `f-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        // Keep the stored blob's type consistent with the preview, even when
        // Files provided no type. Slicing keeps the original bytes intact.
        const blob = type === file.type ? file : file.slice(0, file.size, type);
        await putFile(id, blob, projectId);
        added.push({
          id,
          name: file.name,
          type,
          size: file.size,
          addedAt: new Date().toISOString(),
        });
      }
      if (added.length) onAdd(added);
      if (unsupported.length) {
        setError('Skipped ' + unsupported.join(', ') + '. Choose a .sh3d, .sh3x, PDF or image file.');
      }
    } catch (cause) {
      // Quota or a private-mode browser with IndexedDB disabled. Roll back the
      // blobs that did land so we don't leave orphans behind the metadata.
      for (const a of added) await deleteFile(a.id, projectId, true);
      const reason = cause instanceof DOMException ? cause.name : '';
      setError(reason === 'QuotaExceededError' ? 'Device storage is full. Free up space and try again.'
        : reason === 'NotReadableError' || reason === 'NotFoundError'
          ? 'Could not read the file. Download it to this device in Files and try again.'
          : 'Could not save the selected files. Check device storage and try again.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function openPreview(file: ProjectFile) {
    setError(null);
    setPreview(file);
  }

  function closePreview() {
    setContent(null);
    setPreview(null);
  }

  return (
    <>
      <div className="space-y-2">
        {error && (
          <div className="px-3 py-2.5 rounded-xl bg-red-50 border border-red-200">
            <p role="alert" className="text-xs text-red-800 break-words">{error}</p>
          </div>
        )}

        {files.length === 0 && !busy ? (
          <div className="text-center py-12 px-6">
            <p className="text-ios-gray-600 text-sm">{emptyLabel}</p>
          </div>
        ) : isImages ? (
          <div className="grid grid-cols-3 gap-2">
            {files.map((file) => (
              <Thumbnail key={file.id} file={file} projectId={projectId} onOpen={() => openPreview(file)} />
            ))}
          </div>
        ) : (
          files.map((file) => (
            <Card key={file.id} className="flex items-center gap-3 px-3 py-3">
              <span className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${isSweetHome(file) ? 'bg-teal-50 text-teal-700' : 'bg-red-50 text-red-600'}`}>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
                  <path fillRule="evenodd" d="M4.5 2A1.5 1.5 0 003 3.5v13A1.5 1.5 0 004.5 18h11a1.5 1.5 0 001.5-1.5V7.621a1.5 1.5 0 00-.44-1.06l-3.622-3.622A1.5 1.5 0 0011.88 2H4.5zm3 8.75a.75.75 0 01.75-.75h3.5a.75.75 0 010 1.5h-3.5a.75.75 0 01-.75-.75zm.75 2.25a.75.75 0 000 1.5h3.5a.75.75 0 000-1.5h-3.5z" clipRule="evenodd" />
                </svg>
              </span>
              <button onClick={() => openPreview(file)} className="flex-1 min-w-0 text-left">
                <p className="text-sm font-medium text-teal-900 truncate">{file.name}</p>
                <p className="text-xs text-ios-gray-500">{isSweetHome(file) && 'Sweet Home 3D · '}{formatFileSize(file.size)}</p>
              </button>
              <button
                onClick={() => setConfirmDelete(file)}
                className="w-9 h-9 flex items-center justify-center rounded-lg text-ios-gray-400 active:bg-red-50 active:text-red-600 lg:hover:text-red-600 flex-shrink-0"
                aria-label={`Delete ${file.name}`}
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                  <path fillRule="evenodd" d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.52.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4z" clipRule="evenodd" />
                </svg>
              </button>
            </Card>
          ))
        )}

        {busy && <p className="text-center text-sm text-ios-gray-500 py-3">Saving…</p>}

        <input
          ref={inputRef}
          type="file"
          accept={isImages ? 'image/*' : undefined}
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <button
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="w-full py-3 rounded-xl border border-dashed border-teal-300 text-teal-600 font-semibold text-sm min-h-[44px] active:bg-teal-50 lg:hover:bg-teal-50 disabled:opacity-40"
        >
          {addLabel}
        </button>
      </div>

      {preview && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-black">
          <div
            className="flex items-center gap-2 px-4 flex-shrink-0"
            style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)', paddingBottom: '12px' }}
          >
            <p className="flex-1 min-w-0 text-sm text-white truncate">{preview.name}</p>
            {content && isSweetHome(preview) && (
              <a href={content.url} download={preview.name} className="px-2 py-2 rounded-lg bg-white/15 text-xs font-semibold text-white">Download original</a>
            )}
            {/* The grid tiles are the whole tap target, so deleting a photo
                happens here rather than on the tile itself. */}
            <button
              onClick={() => setConfirmDelete(preview)}
              className="w-9 h-9 flex items-center justify-center text-white active:opacity-60 flex-shrink-0"
              aria-label={`Delete ${preview.name}`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
                <path fillRule="evenodd" d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.52.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4z" clipRule="evenodd" />
              </svg>
            </button>
            <button onClick={closePreview} className="text-white font-semibold text-sm px-2 py-1">
              Done
            </button>
          </div>
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-2 gap-3">
            {!content ? (
              <p role="status" className="text-sm text-white">Opening file…</p>
            ) : isSweetHome(preview) ? (
              <Suspense fallback={<p role="status" className="text-sm text-white">Loading viewer…</p>}>
                <SweetHomePreview blob={content.blob} />
              </Suspense>
            ) : preview.type.startsWith('image/') ? (
              <img src={content.url} alt={preview.name} className="max-w-full max-h-full object-contain" />
            ) : (
              <>
                <iframe title={preview.name} src={content.url} className="w-full flex-1 min-h-0 bg-white rounded-lg" />
                {/*
                  iOS Safari renders a blank frame for a PDF in an iframe, so
                  there's always a way out to the system viewer.
                */}
                <a
                  href={content.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-shrink-0 px-4 py-2.5 rounded-xl bg-white/15 text-white text-sm font-semibold active:opacity-70 lg:hover:opacity-80"
                >
                  Open in new tab
                </a>
              </>
            )}
          </div>
        </div>
      )}

      {/* Renders after the preview because both sit at z-[60] — the later one
          paints on top, and this can be opened from inside the preview. */}
      {confirmDelete && (
        <ConfirmSheet
          title="Delete file"
          message={isRemoteEnabled ? `Remove ${confirmDelete.name} from the project? Uploaded files remain in private storage for recovery.` : `Delete ${confirmDelete.name}? This can't be undone.`}
          confirmLabel="Delete"
          onConfirm={() => {
            deleteFile(confirmDelete.id, projectId);
            onRemove(confirmDelete.id);
            if (preview?.id === confirmDelete.id) closePreview();
            setConfirmDelete(null);
          }}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </>
  );
}

/** Grid tile that loads its own object URL and revokes it on unmount. */
function Thumbnail({ file, projectId, onOpen }: { file: ProjectFile; projectId: string; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    getFileUrl(file.id, projectId).then((u) => {
      if (!live) {
        if (u) URL.revokeObjectURL(u);
        return;
      }
      made = u;
      setUrl(u);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file.id, projectId]);

  return (
    <button
      onClick={onOpen}
      className="aspect-square rounded-xl overflow-hidden bg-ios-gray-100 active:opacity-70 lg:hover:opacity-80"
      aria-label={`Open ${file.name}`}
    >
      {url ? (
        <img src={url} alt={file.name} className="w-full h-full object-cover" />
      ) : (
        <span className="w-full h-full flex items-center justify-center text-[10px] text-ios-gray-400">…</span>
      )}
    </button>
  );
}
