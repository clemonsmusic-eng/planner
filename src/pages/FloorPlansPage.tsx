import { useState } from 'react';
import { useApp } from '../store/AppContext';
import { FileList } from '../components/FileList';
import { ProjectDocHeader, NoProjectState } from '../components/ProjectDocHeader';
import { normalizeDocuments } from '../lib/documents';
import { counts, FinalSourceSheet } from '../components/InventorySheets';
import { isInventoryPlan } from '../lib/finalInventory';

/** Destination plans, including native Sweet Home 3D projects. */
export function FloorPlansPage() {
  const { activeProject, updateDocuments } = useApp();
  const [review, setReview] = useState(false);

  if (!activeProject) {
    return <NoProjectState title="Floor Plans" message="Pick a project to see its floor plans." />;
  }

  const docs = normalizeDocuments(activeProject.documents);
  const files = docs.floorPlans;
  const source = docs.finalInventory?.source;

  return (
    <div className="flex flex-col h-full">
      <ProjectDocHeader
        title="Floor Plans"
        subtitle={`${files.length} ${files.length === 1 ? 'file' : 'files'}`}
      />
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {files.some(isInventoryPlan) && <div className="flex items-center gap-2 bg-teal-50 rounded-xl px-3 py-2 mb-3">
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-sm text-teal-900">Final Inventory</p>
            <p className="truncate text-xs text-ios-gray-600" title={source?.name}>
              {source && docs.finalInventory
                ? counts(docs.finalInventory.items.length) + ' · ' + (files.some(f => f.id === source.id) ? source.name : 'Saved copy')
                : 'Use the items in a floor plan.'}
            </p>
          </div>
          <button type="button" className="min-h-11 shrink-0 text-sm text-teal-800 font-semibold px-2"
            onClick={() => setReview(true)}>Sync from plan</button>
        </div>}
        <FileList
          key={activeProject.id}
          files={files}
          projectId={activeProject.id}
          accept="application/pdf,image/*,.sh3d,.sh3x"
          emptyLabel="No floor plans yet."
          addLabel="+ Add Floor Plan"
          onAdd={(added) =>
            updateDocuments(activeProject.id, (d) => ({ ...d, floorPlans: [...d.floorPlans, ...added] }))
          }
          onRemove={(id) =>
            updateDocuments(activeProject.id, (d) => ({
              ...d,
              floorPlans: d.floorPlans.filter((f) => f.id !== id),
            }))
          }
        />
        <p className="text-center text-xs text-ios-gray-600 mt-3">
          Add a PDF, an image or a Sweet Home 3D file (.sh3d or .sh3x). Select a file to preview it.
        </p>
      </div>
      {review && <FinalSourceSheet project={activeProject} close={() => setReview(false)}
        apply={finalInventory => {
          updateDocuments(activeProject.id, current => ({ ...current, finalInventory }));
          setReview(false);
        }} />}
    </div>
  );
}
