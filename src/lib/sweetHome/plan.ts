import { readBinaryHome, RecordData } from './binary';

export type Point = { x: number; y: number };
export type Drawing =
  | { kind: 'wall'; start: Point; end: Point; thickness: number; arc: number }
  | { kind: 'room'; points: Point[]; name: string; offset: Point }
  | { kind: 'polyline'; points: Point[]; closed: boolean; thickness: number }
  | { kind: 'label'; point: Point; text: string; angle: number }
  | { kind: 'dimensionLine'; start: Point; end: Point; offset: number };

export interface Piece extends Point {
  sourceId?: string;
  positionKnown?: boolean;
  light?: boolean;
  name: string;
  angle: number;
  width: number;
  depth: number;
  height: number;
  planWidth: number;
  planDepth: number;
  opening: boolean;
}

export interface Floor {
  name: string;
  drawings: Drawing[];
  pieces: Piece[];
  background?: Point & { image: string; scale: number };
}

export interface Plan {
  floors: Floor[];
  selected: number;
}

export class PlanError extends Error {}

// Both file formats use centimetres, clockwise angles in radians and a
// top-left origin. Keep those units through rendering and convert for display.
type Fields = Record<string, unknown>;
type SourceItem = { tag: string; fields: Fields; level: unknown; points?: Point[] };
type Source = { items: SourceItem[]; selected: unknown };

const text = (v: unknown) => typeof v === 'string' ? v.slice(0, 500) : '';
const hidden = (f: Fields) => f.visible === false || f.visible === 'false' || f.invisible === true;
const tooLarge = () => new PlanError('This plan has too many objects to preview here. Try exporting a PDF.');
const maxItems = 20_000;
const maxPoints = 100_000;
const furnitureTags = new Set(['pieceOfFurniture', 'doorOrWindow', 'light', 'shelfUnit']);

function num(raw: unknown, fallback = 0): number {
  if (raw instanceof RecordData) raw = raw.fields.value;
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7 ? n : fallback;
}
const xy = (x: unknown, y: unknown): Point => ({ x: num(x), y: num(y) });

function xmlSource(bytes: Uint8Array): Source {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('This plan uses an unsupported XML declaration.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const home = doc.documentElement;
  if (home.localName !== 'home' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('The file does not contain a readable Sweet Home 3D plan.');
  }
  const items: SourceItem[] = [];
  let pointCount = 0;
  function walk(parent: Element, inherited: string | null, depth: number) {
    if (depth > 48) throw tooLarge();
    for (const el of parent.children) {
      if (items.length >= maxItems) throw tooLarge();
      const tag = el.localName;
      const level = el.getAttribute('level') || inherited;
      if (tag === 'furnitureGroup') {
        if (el.getAttribute('visible') !== 'false') walk(el, level, depth + 1);
        continue;
      }
      if (!furnitureTags.has(tag) && !['level', 'room', 'wall', 'label', 'dimensionLine', 'polyline', 'backgroundImage'].includes(tag)) continue;
      const fields: Fields = Object.fromEntries(Array.from(el.attributes, a => [a.name, a.value]));
      if (tag === 'label') fields.text = el.getElementsByTagName('text')[0]?.textContent ?? el.textContent;
      const item: SourceItem = { tag, fields, level };
      if (tag === 'room' || tag === 'polyline') {
        const points = el.getElementsByTagName('point');
        pointCount += points.length;
        if (pointCount > maxPoints) throw tooLarge();
        item.points = Array.from(points, p => xy(p.getAttribute('x'), p.getAttribute('y')));
      }
      items.push(item);
      if (tag === 'level') walk(el, el.getAttribute('id'), depth + 1);
    }
  }
  walk(home, null, 0);
  return { items, selected: home.getAttribute('selectedLevel') };
}

function binarySource(bytes: Uint8Array): Source {
  const home = readBinaryHome(bytes).fields;
  const items: SourceItem[] = [];
  let pointCount = 0;
  let recordCount = 0;
  function records(v: unknown) {
    if (!(v instanceof RecordData)) return [];
    recordCount += v.items.length;
    if (recordCount > maxItems) throw tooLarge();
    return v.items.filter((x): x is RecordData => x instanceof RecordData);
  }
  function background(value: unknown, level: unknown) {
    if (!(value instanceof RecordData)) return;
    const f = value.fields;
    const url = f.image instanceof RecordData && f.image.fields.url;
    if (url instanceof RecordData) {
      items.push({ tag: 'backgroundImage', level, fields: { ...f, image: text(url.fields.file).split('!/').pop() } });
    }
  }
  background(home.backgroundImage, null);
  // Legacy levels may have no id. Java references preserve their identity.
  for (const level of records(home.levels)) {
    items.push({ tag: 'level', fields: { id: level, name: level.fields.name }, level });
    background(level.fields.backgroundImage, level);
  }
  for (const tag of ['room', 'wall', 'polyline', 'label', 'dimensionLine']) {
    for (const rec of records(home[tag + 's'])) {
      const fields = rec.fields;
      const item: SourceItem = { tag, fields, level: fields.level };
      if (Array.isArray(fields.points)) {
        pointCount += fields.points.length;
        if (pointCount > maxPoints) throw tooLarge();
        item.points = fields.points.filter(Array.isArray).map(p => xy(p[0], p[1]));
      }
      items.push(item);
    }
  }
  const seen = new Set<RecordData>();
  function addFurniture(list: unknown, inherited: unknown, depth: number) {
    if (depth > 48) throw tooLarge();
    for (const rec of records(list)) {
      if (seen.has(rec) || hidden(rec.fields)) continue;
      seen.add(rec);
      const level = rec.fields.level ?? inherited;
      if (rec.fields.furniture) addFurniture(rec.fields.furniture, level, depth + 1);
      else {
        const tag = rec.name.endsWith('HomeDoorOrWindow') ? 'doorOrWindow'
          : rec.name.endsWith('HomeLight') ? 'light' : 'pieceOfFurniture';
        items.push({ tag, fields: rec.fields, level });
      }
    }
  }
  // New writers include flattened copies for compatibility. Read only one.
  addFurniture(home.furnitureWithGroups ?? home.furnitureWithDoorsAndWindows ?? home.furniture, null, 0);
  return { items, selected: home.selectedLevel };
}

export function decodePlan(bytes: Uint8Array): Plan {
  const { items, selected } = bytes[0] === 0xac && bytes[1] === 0xed ? binarySource(bytes) : xmlSource(bytes);
  const floors: Floor[] = [];
  const levels = new Map<unknown, number>();
  for (const { tag, fields } of items) {
    if (tag !== 'level') continue;
    levels.set(fields.id, floors.length);
    floors.push({ name: text(fields.name) || 'Level ' + (floors.length + 1), pieces: [], drawings: [] });
  }
  if (!floors.length) floors.push({ name: 'Floor plan', pieces: [], drawings: [] });

  for (const { tag, fields: f, level, points = [] } of items) {
    const floor = floors[levels.get(level) ?? 0];
    if (hidden(f)) continue;
    if (tag === 'backgroundImage') {
      const pixels = Math.hypot(num(f.scaleDistanceXEnd) - num(f.scaleDistanceXStart), num(f.scaleDistanceYEnd) - num(f.scaleDistanceYStart));
      const scale = pixels ? num(f.scaleDistance) / pixels : 1;
      floor.background = { image: text(f.image), x: -num(f.xOrigin), y: -num(f.yOrigin), scale: scale > 0 ? scale : 1 };
    } else if (tag === 'room' && points.length >= 3) {
      floor.drawings.push({ kind: tag, points, name: text(f.name), offset: xy(f.nameXOffset, f.nameYOffset) });
    } else if (tag === 'polyline' && points.length >= 2) {
      floor.drawings.push({ kind: tag, points, thickness: num(f.thickness, 1), closed: String(f.closedPath) === 'true' });
    } else if (tag === 'wall' || tag === 'dimensionLine') {
      const start = xy(f.xStart, f.yStart);
      const end = xy(f.xEnd, f.yEnd);
      floor.drawings.push(tag === 'wall'
        ? { kind: tag, start, end, thickness: Math.max(1, num(f.thickness, 8)), arc: num(f.arcExtent) }
        : { kind: tag, start, end, offset: num(f.offset) });
    } else if (tag === 'label') {
      floor.drawings.push({ kind: tag, point: xy(f.x, f.y), text: text(f.text), angle: num(f.angle) });
    } else if (furnitureTags.has(tag)) {
      const width = num(f.width);
      const depth = num(f.depth);
      const opening = tag === 'doorOrWindow' || String(f.doorOrWindow) === 'true';
      floor.pieces.push({
        sourceId: text(f.id) || undefined, light: tag === 'light',
        positionKnown: Number.isFinite(num(f.x, NaN)) && Number.isFinite(num(f.y, NaN)),
        ...xy(f.x, f.y), width, depth, height: num(f.height), angle: num(f.angle), opening,
        planWidth: Math.max(1, num(f.widthInPlan, width)), planDepth: Math.max(1, num(f.depthInPlan, depth)),
        name: text(f.name) || (opening ? 'Door or window' : 'Furniture'),
      });
    }
  }
  return { floors, selected: levels.get(selected) ?? 0 };
}

/** Use the same visible pieces in the plan viewer and Final inventory. */
export function floorFurniture(floor: Floor) {
  return floor.pieces.filter(piece => !piece.opening);
}
