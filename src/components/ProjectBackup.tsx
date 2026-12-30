import { useState } from 'react';
import { useApp } from '../store/AppContext';
import type { Project } from '../types';

import { parseBackup, recoveredCopy } from '../lib/projectBackup';

export function ProjectBackup() {
  const { state, dispatch } = useApp();
  const [projects, setProjects] = useState<Project[]>([]);
  const [index, setIndex] = useState(0);

  function download() {
    const data = JSON.stringify({ format: 'st-projects-v1', projects: state.projects });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    link.download = 'planner-projects-' + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function restore() {
    const p = projects[index];
    if (!window.confirm('Add this project as a separate archived copy? It will sync with the team and its supply usage may affect inventory.')) return;
    dispatch({ type: 'CREATE_PROJECT', project: recoveredCopy(p) });
  }

  return <details className="rounded-xl border p-3 text-sm space-y-3">
    <summary className="font-semibold text-teal-800 cursor-pointer">Project backup and recovery</summary>
    <p>Includes saved projects and published schedules on this device. Excludes private drafts, files, contacts outside projects, team lists and settings. Keep this file private.</p>
    <button className="text-teal-800 font-semibold" disabled={!state.projects.length} onClick={download}>
      Download project backup ({state.projects.length})
    </button>
    <label className="block">Choose a trusted backup to recover one project
      <input className="block w-full mt-2" type="file" accept=".json" onChange={async e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        setProjects([]);
        setIndex(0);
        if (!file) return;
        try { setProjects(parseBackup(await file.text())); }
        catch { window.alert('Could not read this project backup. No projects were changed.'); }
      }} />
    </label>
    {projects.length > 0 && <>
      <select aria-label="Project to recover" className="w-full" value={index} onChange={e => setIndex(Number(e.target.value))}>
        {projects.map((p, i) => <option key={i} value={i}>{p.inputs.clientName} — {p.inputs.projectName}</option>)}
      </select>
      <button onClick={restore} className="text-teal-800 font-semibold">Recover as archived copy</button>
    </>}
  </details>;
}
