import type { PDFPageProxy } from 'pdfjs-dist';
import { loadPdfjs } from '../pdfImport';
import { columnFor, readRow, sectionFor, type Field, type InventoryImport } from './rows';

type Pdf = Awaited<ReturnType<typeof loadPdfjs>>;
type Run = { x: number; y: number; width: number; height: number; text: string };
type Column = Run & { field: Field };
type Marks = { vertical: number[]; horizontal: number[]; checks: { x: number; y: number }[] };
const center = (run: Run) => run.x + run.width / 2;

// PDF checkboxes are often vector paths, not text. A checked box can be a
// separate tick or a diagonal cutout inside the outline of a filled square.
async function pageMarks(page: PDFPageProxy, { OPS, Util }: Pdf): Promise<Marks> {
  const marks: Marks = { vertical: [], horizontal: [], checks: [] };
  const { fnArray, argsArray } = await page.getOperatorList();
  const stack: number[][] = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], args = argsArray[i];
    if (op === OPS.save) stack.push(matrix);
    if (op === OPS.restore) matrix = stack.pop() ?? matrix;
    if (op === OPS.transform) matrix = Util.transform(matrix, args);
    if (op !== OPS.constructPath || !args[2]) continue;
    const [commands, points, bounds] = args;
    const [x, y] = Util.applyTransform([bounds[0], bounds[1]], matrix);
    const [right, top] = Util.applyTransform([bounds[2], bounds[3]], matrix);
    const w = Math.abs(right - x), h = Math.abs(top - y);
    if (w < 0.5 && h >= 12) marks.vertical.push(x);
    if (h < 0.5 && w >= 100) marks.horizontal.push(y);
    if (w < 2 || w > 18 || h < 2 || h > 18) continue;
    const lastMove = commands.lastIndexOf(OPS.moveTo);
    if (lastMove < 0) continue;
    const tail = commands.slice(lastMove + 1);
    const lines = tail.filter((c: number) => c === OPS.lineTo).length;
    if (lines < 2 || tail.some((c: number) => c !== OPS.lineTo && c !== OPS.closePath)) continue;
    let diagonal = 0;
    for (let j = points.length - 2 * lines; j < points.length; j += 2) {
      if (points[j] !== points[j-2] && points[j+1] !== points[j-1]) diagonal++;
    }
    if (diagonal >= 2) marks.checks.push({ x: (x + right) / 2, y: (y + top) / 2 });
  }
  for (const field of await page.getAnnotations()) {
    if (!field.checkBox || !field.fieldValue || field.fieldValue === 'Off') continue;
    const [x, y, right, top] = field.rect;
    marks.checks.push({ x: (x + right) / 2, y: (y + top) / 2 });
  }
  return marks;
}

function headerColumns(line: Run[]) {
  const columns: Column[] = [];
  for (const run of line) {
    // pdf.js can join two adjacent, tightly spaced column titles.
    const joined = /^(wishlist)\s+(origination location)$/i.exec(run.text);
    if (joined) {
      const width = run.width * (joined[1].length + 1) / run.text.length;
      columns.push({ ...run, field: 'wishlist', width },
        { ...run, field: 'originLocation', x: run.x + width, width: run.width - width });
      continue;
    }
    const field = columnFor(run.text);
    if (field) columns.push({ ...run, field });
  }
  return columns.some(c => c.field === 'item') && columns.length >= 2 ? columns : [];
}

function columnStarts(columns: Column[], marks: Marks) {
  const grid = [...new Set(marks.vertical)].sort((a,b) => a-b)
    .filter(x => x > center(columns[0]) && x < center(columns[columns.length - 1]));
  if (grid.length === columns.length - 1) return [-Infinity, ...grid];
  return columns.map((col, i) => {
    if (!i) return -Infinity;
    const prev = columns[i - 1];
    if (prev.field === 'itemNumber') return Math.min(col.x - 1, center(prev) + Math.max(7, prev.height));
    if (col.field === 'width' && columns[i + 1]?.field === 'depth') {
      return center(col) - (center(columns[i + 1]) - center(col)) / 2;
    }
    if (['width', 'depth', 'height', 'wishlist'].includes(col.field)) return (center(prev) + center(col)) / 2;
    // Room headings may be centred while their values start at the left edge.
    // Split the space between headings, with a small allowance for cell padding.
    const gap = col.x - (prev.x + prev.width);
    return col.x - Math.max(3, Math.min(col.height * 1.5, gap / 2));
  });
}

function linesOf(runs: Run[]) {
  const lines: Run[][] = [];
  for (const run of runs.sort((a,b) => b.y - a.y)) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0].y - run.y) < 2.5) last.push(run);
    else lines.push([run]);
  }
  return lines.map(line => line.sort((a,b) => a.x - b.x));
}

async function readPage(page: PDFPageProxy, pdf: Pdf) {
  const text = await page.getTextContent();
  const lines = linesOf(text.items.flatMap(t => 'str' in t && t.str.trim() ? [{
    x: t.transform[4], y: t.transform[5], width: t.width, height: t.height, text: t.str.trim(),
  }] : []));
  const headerIndex = lines.findIndex(line => headerColumns(line).length > 0);
  if (headerIndex < 0) return [];
  const columns = headerColumns(lines[headerIndex]);
  const section = lines.slice(0, headerIndex).flat().map(r => sectionFor(r.text)).find(Boolean);
  const marks = await pageMarks(page, pdf);
  const starts = columnStarts(columns, marks);
  const fieldAt = (x: number) => columns[starts.filter(start => start <= x).length - 1].field;
  const headerY = columns[0].y;
  const rules = [...new Set(marks.horizontal)].filter(y => y < headerY).sort((a,b) => b-a);
  const cells = new Map<number, Partial<Record<Field,string>>>();
  const topOfRow = new Map<number, number>();
  for (const line of lines.slice(headerIndex + 1)) {
    if (headerColumns(line).length || /^page\s+\d+\s+of\s+\d+$/i.test(line[0].text)) continue;
    const y = line[0].y;
    // Printed grid lines keep wrapped names and comments in a single row.
    const idx = rules.length >= 2 ? rules.findIndex(boundary => y > boundary) : -1;
    const row = idx >= 0 ? rules[idx] : y;
    const current = cells.get(row) ?? {};
    for (const run of line) {
      const field = fieldAt(run.x);
      current[field] = [current[field], run.text].filter(Boolean).join(' ');
    }
    cells.set(row, current);
    if (!topOfRow.has(row)) topOfRow.set(row, y);
  }
  const rows = [...cells.entries()];
  const result: InventoryImport['rows'] = [];
  for (const [index, [bottom, values]] of rows.entries()) {
    const top = topOfRow.get(bottom)!;
    const previous = result[result.length - 1];
    // In merged number cells the label may sit between two item baselines.
    if (previous && !values.item && values.itemNumber && !previous.itemNumber &&
        index && topOfRow.get(rows[index - 1][0])! - top < columns[0].height * 1.25) {
      previous.itemNumber = values.itemNumber;
      continue;
    }
    if (columns.some(c => c.field === 'itemNumber')) values.itemNumber ??= '';
    if (columns.some(c => c.field === 'wishlist')) {
      const upper = rules.includes(bottom) ? (rules[rules.indexOf(bottom)-1] ?? headerY) : top + columns[0].height;
      if (marks.checks.some(p => p.y >= bottom - 1 && p.y < upper && fieldAt(p.x) === 'wishlist')) {
        values.wishlist = 'yes';
      }
    }
    const item = readRow(values, section);
    if (item) result.push(item);
  }
  return result;
}

export async function readInventoryPdf(file: Blob, reader?: Pdf): Promise<InventoryImport> {
  const pdf = reader ?? await loadPdfjs();
  const task = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
  const result: InventoryImport = { rows: [], warnings: [] };
  try {
    const doc = await task.promise;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const rows = await readPage(page, pdf);
      page.cleanup();
      if (rows.length) result.rows.push(...rows);
      else result.warnings.push('No filled inventory rows found on page ' + i + '.');
    }
  } finally {
    await task.destroy();
  }
  if (!result.rows.length) throw new Error('No readable inventory table found. Choose a PDF with selectable text, an Item or Name header and other columns, or use Excel.');
  return result;
}
