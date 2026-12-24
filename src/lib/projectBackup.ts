import type { Project } from '../types';

export function parseBackup(raw: string): Project[] {
  const data = JSON.parse(raw);
  if (data?.format !== 'st-projects-v1' || !Array.isArray(data.projects) ||
      !data.projects.length || !data.projects.every((p: Project) =>
        typeof p?.id === 'string' && typeof p.inputs?.clientName === 'string' &&
        typeof p.inputs.projectName === 'string' && Array.isArray(p.inputs.contractedServices) &&
        (p.schedule === null || (Array.isArray(p.schedule?.days) &&
          p.schedule.days.every(day => Array.isArray(day?.entries)))))) {
    throw new Error('Invalid project backup');
  }
  return data.projects;
}

export function recoveredCopy(p: Project): Project {
  const now = new Date().toISOString();
  return {
    ...p, id: crypto.randomUUID(), createdAt: now, updatedAt: now,
    inputs: { ...p.inputs, status: 'archived', projectName: 'Recovered — ' + p.inputs.projectName },
  };
}
