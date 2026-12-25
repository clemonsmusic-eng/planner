import { useApp } from '../store/AppContext';
import { FileList } from '../components/FileList';
import { ProjectDocHeader, NoProjectState } from '../components/ProjectDocHeader';
import { normalizeDocuments } from '../lib/documents';

/** Destination plans, including native Sweet Home 3D projects. */
export function FloorPlansPage() {
  const { activeProject, updateDocuments } = useApp();

  if (!activeProject) {
    return <NoProjectState title="Floor Plans" message="Pick a project to see its floor plans." />;
  }

  const docs = normalizeDocuments(activeProject.documents);
  const files = docs.floorPlans;

  return (
    <div className="flex flex-col h-full">
      <ProjectDocHeader
        title="Floor Plans"
        subtitle={`${files.length} ${files.length === 1 ? 'file' : 'files'}`}
      />
      <div className="flex-1 overflow-y-auto px-4 py-4">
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
    </div>
  );
}
