import type { PlanEntry } from './finalInventory';
import { loadPdfjs } from './pdfImport';

type Run = { x: number; y: number; width: number; text: string };
type Header = { name: Run; width: Run; depth: Run; height?: Run; left: number; right: number };
const middle = (r: Run) => r.x + r.width / 2;

function tableHeader(row: Run[]): Header | undefined {
  const name = row.find(r => /^(name|item|description|furniture|item name)$/i.test(r.text));
  const width = row.find(r => /^w(idth)?(\s*\(.*\))?$/i.test(r.text));
  const depth = row.find(r => /^d(epth)?(\s*\(.*\))?$/i.test(r.text));
  const height = row.find(r => /^h(eight)?(\s*\(.*\))?$/i.test(r.text));
  if (!name || !width || !depth || !(name.x < width.x && width.x < depth.x)) return;
  const first = row.indexOf(name), last = row.indexOf(height ?? depth);
  const left = first ? (row[first - 1].x + row[first - 1].width + name.x) / 2 : 0;
  const right = row[last + 1]?.x ?? middle(row[last]) + (middle(depth) - middle(width)) * 0.75;
  return { name, width, depth, height, left, right };
}

// Only read rows under a recognizable furniture table header. Room labels and
// measurements printed on the drawing itself are not inventory items.
export function pdfTableEntries(runs: Run[]): PlanEntry[] {
  const lines: Run[][] = [];
  for (const run of runs.sort((a, b) => b.y - a.y)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - run.y) <= 2.5) line.push(run);
    else lines.push([run]);
  }
  let header: Header | undefined;
  const entries: PlanEntry[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    const next = tableHeader(line);
    if (next) { header = next; continue; }
    if (!header) continue;
    const { left, right, width, depth, height } = header;
    const start = middle(width) - (middle(depth) - middle(width)) / 2;
    const cells = ['', '', '', ''];
    for (const run of line) {
      const x = middle(run);
      if (x < left || x >= right) continue;
      const column = x < start ? 0 : x < (middle(width) + middle(depth)) / 2 ? 1
        : !height || x < (middle(depth) + middle(height)) / 2 ? 2 : 3;
      cells[column] = (cells[column] + ' ' + run.text).trim();
    }
    const [item, w, d, h] = cells;
    const measure = (v: string) => /^(?:[\d.,'’"″′\s/½¼¾⅛⅜⅝⅞-]+(?:cm|mm|in|ft|m)?|R|—)$/i.test(v);
    if (!item || !/\d/.test(w + d) || [w, d, h].some(v => v && !measure(v))) continue;
    entries.push({ item, width: w, depth: d, height: h });
  }
  return entries;
}

export async function readPdfInventory(blob: Blob) {
  const pdf = await loadPdfjs();
  const task = pdf.getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false });
  try {
    const doc = await task.promise;
    const entries: PlanEntry[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const runs = content.items.flatMap(item => 'str' in item && item.str.trim() ? [{
        x: item.transform[4], y: item.transform[5], width: item.width, text: item.str.trim(),
      }] : []);
      entries.push(...pdfTableEntries(runs));
      page.cleanup();
    }
    return entries;
  } finally {
    await task.destroy();
  }
}
