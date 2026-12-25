import { BlobReader, ZipReader, type FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js';
import { decodePlan, PlanError, type Plan } from './plan';

export interface PlanFile extends Plan {
  background: (image: string) => Promise<Blob | null>;
}

const maxPlanBytes = 16 * 1024 * 1024;
const invalid = 'This file could not be read as a Sweet Home 3D project. Check the file or save a new copy in Sweet Home 3D.';

async function readEntry(entry: FileEntry): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.encrypted) throw new PlanError('Save an unencrypted copy of this plan to preview it.');
  if (entry.uncompressedSize > maxPlanBytes) throw new PlanError('The plan data is too large to preview here. Try exporting a PDF.');
  return new Uint8Array(await entry.arrayBuffer());
}

// Only read embedded raster images. Never request an external URL from a plan.
async function readImage(entry?: FileEntry): Promise<Blob | null> {
  if (!entry) return null;
  const bytes = await readEntry(entry);
  const type = bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
    : bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png'
    : bytes[0] === 0x47 && bytes[1] === 0x49 ? 'image/gif'
    : bytes[0] === 0x52 && bytes[8] === 0x57 ? 'image/webp' : null;
  return type ? new Blob([bytes], { type }) : null;
}

export async function readPlan(file: Blob): Promise<PlanFile> {
  try {
    const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (signature[0] !== 0x50 || signature[1] !== 0x4b) {
      // Some exports contain just the XML document.
      if (file.size > maxPlanBytes) throw new PlanError('The plan data is too large to preview here. Try exporting a PDF.');
      return { ...decodePlan(new Uint8Array(await file.arrayBuffer())), background: async () => null };
    }

    // Read the directory and layout only. Models and textures can account
    // for hundreds of MB even when the plan itself is quite small.
    const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false, checkCrc32: true });
    const files = new Map<string, FileEntry>();
    try {
      let count = 0;
      for await (const entry of reader.getEntriesGenerator()) {
        if (++count > 25_000) throw new PlanError('Too many files in this plan to preview it here.');
        if (!entry.directory) files.set(entry.filename, entry);
      }
      const paths = [...files.keys()];
      const path = paths.find(p => /^home\.xml$/i.test(p)) ?? paths.find(p => /^home$/i.test(p))
        ?? paths.find(p => /\/home\.xml$/i.test(p)) ?? paths.find(p => /\/home$/i.test(p));
      if (!path) throw new PlanError('No Sweet Home 3D layout was found inside this file.');
      const base = path.slice(0, path.lastIndexOf('/') + 1);
      let plan: Plan;
      try {
        plan = decodePlan(await readEntry(files.get(path)!));
      } catch (error) {
        // Desktop saves can have a second, binary copy beside Home.xml.
        const backup = files.get(base + 'Home');
        if (error instanceof PlanError || !/\.xml$/i.test(path) || !backup) throw error;
        plan = decodePlan(await readEntry(backup));
      }
      return { ...plan, background: name => readImage(files.get(base + name)) };
    } finally {
      // BlobReader entries still support random access after closing the directory.
      await reader.close();
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotReadableError') {
      throw new PlanError('The browser couldn’t read this file. Make sure it’s available on this device and try again.');
    }
    throw error instanceof PlanError ? error : new PlanError(invalid);
  }
}
