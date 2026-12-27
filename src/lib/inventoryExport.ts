import { buildTablePdf, type PdfTableColumn } from './pdf';
import { buildXlsx, type SheetColumn } from './xlsx';
import { categoryNames, type InventorySheet } from './projectInventory';
import type { InventoryVersion, Project } from '../types';

const columns: (SheetColumn & PdfTableColumn)[] = [
  { header: '#', width: 8, weight: 24, align: 'center' },
  { header: 'Item', width: 30, weight: 99 },
  { header: 'W', width: 9, weight: 29, align: 'center' },
  { header: 'D', width: 9, weight: 29, align: 'center' },
  { header: 'H', width: 9, weight: 29, align: 'center' },
  { header: 'Wishlist', width: 12, weight: 35, align: 'center', checkbox: true },
  { header: 'Origination Location', width: 24, weight: 84 },
  { header: 'Destination Location', width: 24, weight: 84 },
  { header: 'Comments', width: 48, weight: 151 },
];

function baseName(project: Project, sheets: InventorySheet[], wishlist: boolean, version?: InventoryVersion) {
  const label = project.inputs.clientName || project.inputs.projectName || 'Project';
  const safe = label.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');
  const section = sheets.length === 1 ? '-' + categoryNames[sheets[0].category] : '';
  return (safe || 'Project') + '-Project-Inventory' + (version ? '-' + version : '') + section + (wishlist ? '-Wishlist' : '');
}

function values(row: InventorySheet['items'][number]) {
  return [row.itemNumber, row.item, row.width, row.depth, row.height, row.wishlist ? 'Yes' : '',
    row.originLocation, row.destinationLocation, row.comments];
}

export function inventoryToPdf(project: Project, sheets: InventorySheet[], wishlist: boolean, version?: InventoryVersion) {
  const { clientName, projectName, community } = project.inputs;
  const blob = buildTablePdf({
    title: ['Project Inventory', version, wishlist && 'Wishlist'].filter(Boolean).join(' - '),
    subtitle: [clientName || projectName, community, new Date().toLocaleDateString()].filter(Boolean).join('  -  '),
    landscape: false,
    columns,
    sections: sheets.map(({ category, items, nextNumber }) => {
      const rows = items.map(values);
      // Leave room for handwritten entries on the printed form only.
      const last = { furniture: 43, pictures: 15, lamps: 10, rugs: 10 }[category];
      if (!wishlist && version !== 'Final') {
        for (let n = nextNumber; n <= last; n++) {
          rows.push(columns.map((_, i) => i === 0 ? String(n) : ''));
        }
      }
      return { label: categoryNames[category], rows };
    }),
  });
  return { blob, filename: baseName(project, sheets, wishlist, version) + '.pdf' };
}

export function inventoryToXlsx(project: Project, sheets: InventorySheet[], wishlist: boolean, version?: InventoryVersion) {
  const blob = buildXlsx(columns, sheets.map(({ category, items }) => ({
    name: categoryNames[category],
    rows: items.map(row => values(row).map((value, i) =>
      i >= 2 && i <= 4 ? numberOrText(value) : value
    )),
  })));
  return { blob, filename: baseName(project, sheets, wishlist, version) + '.xlsx' };
}

function numberOrText(value: string): number | string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : trimmed;
}

/** Hand a generated file to the browser's download / share flow. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick — Safari needs the URL to still be live when the
  // click is handled.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
