import qrcode from 'qrcode-generator';
import { buildLabelsPdf, buildTablePdf } from './pdf';
import { inventoryNumber, inventoryUrl, roomGroups, type PrintKind } from './inventoryTracking';
import type { InventoryItem, InventoryVersion, Project } from '../types';

export function labelMatrix(url: string): boolean[][] {
  const code = qrcode(0,'M');
  code.addData(url);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length:size },(_,y) => Array.from({ length:size },(_,x) => code.isDark(y,x)));
}

export function labelsPdf(project:Project, rows: InventoryItem[], base:string) {
  const labels = rows.map(row => ({
    code:inventoryNumber(project.id,row), item:row.item || 'Untitled item',
    route:row.destinationLocation?.trim() || 'No destination room',
    note:row.disposition || 'Undecided',
  }));
  if (new Set(labels.map(l => l.code)).size !== labels.length)
    throw new Error('Repeated item IDs detected. Review the inventory before printing labels.');
  return buildLabelsPdf(labels,code => labelMatrix(inventoryUrl(base,code)));
}

export function roomPdf(project: Project, rows: InventoryItem[], version:InventoryVersion, kind:PrintKind) {
  const packing = kind === 'Packing';
  return buildTablePdf({
    title:kind + ' sheet',
    subtitle:[project.inputs.clientName || project.inputs.projectName, project.inputs.community,
      version + ' Inventory', packing ? 'By origin room' : 'By destination room'].filter(Boolean).join(' · '),
    columns:[
      {header:packing ? 'Packed' : 'Placed',weight:38,checkbox:true,align:'center'},
      {header:'Tracking ID',weight:93},{header:'Label',weight:32},{header:'Item',weight:103},
      {header:'W x D x H',weight:66},{header:'Disposition',weight:60},
      {header:packing ? 'Destination' : 'Origin',weight:87},{header:'Status',weight:48},{header:'Notes',weight:134},
    ],
    sections:roomGroups(rows,kind).map(group => ({label:group.name,rows:group.items.map(row => [
      (packing ? ['Packed','Loaded','Placed'] : ['Placed']).includes(row.trackingStatus ?? '') ? 'Yes' : '',
      inventoryNumber(project.id,row),row.itemNumber ?? '',row.item,
      [row.width,row.depth,row.height].map(v => v || '-').join(' x '),row.disposition || 'Undecided',
      (packing ? row.destinationLocation : row.originLocation) || '',row.trackingStatus || '',row.comments,
    ])})),
  });
}
