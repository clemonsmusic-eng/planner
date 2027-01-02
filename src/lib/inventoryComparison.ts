import type { FinalInventory, InventoryItem, ProjectDocuments } from '../types';
import { categoryFor, keyedPieces, type PlanEntry } from './finalInventory';
import { prepareInventory } from './projectInventory';

type Rooms = NonNullable<ProjectDocuments['roomDimensions']>;
type Comparison = {
  initial?: InventoryItem;
  final?: InventoryItem;
  excluded?: InventoryItem;
  plan?: PlanEntry;
  repeated?: boolean;
};
type Slot = 'initial' | 'final' | 'plan';
export type Difference = 'Name' | 'Width' | 'Depth' | 'Height' | 'Destination' | 'Origin' | 'Disposition' |
  'Comments' | 'Wishlist' | 'Section' | 'Number';

const clean = (s?: string) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const nameKey = (s: string) => clean(s).replace(/^#?\d+[.\s):–-]+/, '');
const fractions: Record<string, string> = {
  '½':'1/2','¼':'1/4','¾':'3/4','⅛':'1/8','⅜':'3/8','⅝':'5/8','⅞':'7/8',
};

/** The printed inventory uses inches. Never guess a value for descriptions,
 * ranges or measurements that cannot be parsed in full. */
export function inchesOf(raw?: string): number | undefined {
  const input = clean(raw).replace(/[′’]/g,"'").replace(/[″”]/g,'"')
    .replace(/[½¼¾⅛⅜⅝⅞]/g, v => ' ' + fractions[v]).trim();
  if (!input || input.length > 60) return;
  const metric = /^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/.exec(input);
  if (metric) {
    const result = +metric[1] * (metric[2] === 'cm' ? 1 : metric[2] === 'mm' ? 0.1 : 100) / 2.54;
    return result > 0 ? result : undefined;
  }
  const ft = /^(\d+(?:\.\d+)?)\s*(?:'|ft\.?|feet|foot)\s*-?\s*/.exec(input);
  const rest = input.slice(ft?.[0].length ?? 0).replace(/\s*(?:in\.?|inches|inch|")$/, '');
  let value = ft ? +ft[1] * 12 : 0;
  if (rest) {
    const fraction = /^(?:(\d+)[ -])?(\d+)\/(\d+)$/.exec(rest);
    if (fraction && +fraction[3] > 0) value += +(fraction[1] ?? 0) + +fraction[2] / +fraction[3];
    else if (/^(?:\d*\.)?\d+$/.test(rest)) value += +rest;
    else return;
  }
  return value > 0 && Number.isFinite(value) ? value : undefined;
}

const dimensions = (row: PlanEntry | InventoryItem) => {
  const width = inchesOf(row.width);
  const depth = clean(row.depth) === 'r' ? width : inchesOf(row.depth);
  return { width, depth };
};

function measurementChanged(values: string[]) {
  const value = inchesOf(values[0]);
  return values.slice(1).some(v => {
    const compared = inchesOf(v);
    return value && compared ? Math.abs(value - compared) > 0.051 : clean(values[0]) !== clean(v);
  });
}

// First join known identities. A fallback match by name is only a display
// aid. Comparing inventories must never change project links or labels.
function align(initial: InventoryItem[], final: FinalInventory | undefined, plan: PlanEntry[]) {
  const rows: Comparison[] = initial.map(item => ({ initial:item }));
  const byId = new Map(rows.map(row => [row.initial!.id,row]));
  const removed = new Set(final?.removed);
  const pending: Comparison[] = [];
  for (const item of [...(final?.items ?? []), ...(final?.removed ?? [])]) {
    const prior = item.initialItemId && byId.get(item.initialItemId);
    const excluded = removed.has(item);
    const value = excluded ? { excluded:item } : { final:item };
    if (prior && !prior.final && !prior.excluded) Object.assign(prior,value);
    else pending.push(value);
  }

  function candidates(available: Comparison[]) {
    const queues = new Map<string,{ rows:Comparison[]; next:number }>();
    for (const row of available) {
      const name = nameKey((row.final || row.excluded || row.initial)!.item);
      if (!name) continue;
      const queue = queues.get(name) ?? { rows:[], next:0 };
      queue.rows.push(row);
      queues.set(name,queue);
    }
    return (name: string) => {
      const queue = queues.get(nameKey(name));
      if (!queue) return;
      const match = queue.rows[queue.next++];
      if (match && queue.rows.length > 1) match.repeated = true;
      return match;
    };
  }
  const findInitial = candidates(rows.filter(row => !row.final && !row.excluded));
  for (const item of pending) {
    const incoming = (item.final || item.excluded)!;
    const row = !incoming.initialItemId && findInitial(incoming.item);
    if (row) Object.assign(row,item);
    else rows.push(item);
  }
  const byPlanKey = new Map<string,Comparison>();
  for (const row of rows) {
    const key = (row.final || row.excluded)?.planKey;
    if (key) byPlanKey.set(key,row);
  }
  const unmatched: PlanEntry[] = [];
  for (const {piece,planKey} of keyedPieces(plan)) {
    const row = byPlanKey.get(planKey);
    if (row) row.plan = piece;
    else unmatched.push(piece);
  }
  // Distinct native IDs represent distinct objects, even with identical names.
  const findRow = candidates(rows.filter(row => !row.plan && !(row.final || row.excluded)?.planKey));
  for (const piece of unmatched) {
    const row = findRow(piece.item);
    if (row) row.plan = piece;
    else rows.push({ plan:piece });
  }
  return rows;
}

function differences({initial, final, plan}: Comparison) {
  const changed: Difference[] = [];
  const sources = [initial,final,plan].filter((i): i is InventoryItem | PlanEntry => !!i);
  if (sources.some(item => clean(item.item) !== clean(sources[0].item))) changed.push('Name');
  if (sources.length > 1) {
    if (measurementChanged(sources.map(r => r.width))) changed.push('Width');
    if (measurementChanged(sources.map(r => clean(r.depth) === 'r' ? r.width : r.depth))) changed.push('Depth');
    if (measurementChanged(sources.map(r => r.height))) changed.push('Height');
  }
  const rooms = [initial?.destinationLocation,final?.destinationLocation,plan?.placement?.room || plan?.destination]
    .filter((v): v is string => v !== undefined);
  // A PDF inventory table has no room field. A missing field is not an edit.
  if (new Set(rooms.map(clean)).size > 1) changed.push('Destination');
  if (initial && final) {
    if (clean(initial.originLocation) !== clean(final.originLocation)) changed.push('Origin');
    if (clean(initial.comments) !== clean(final.comments)) changed.push('Comments');
    if (initial.disposition !== final.disposition) changed.push('Disposition');
    if (!!initial.wishlist !== !!final.wishlist) changed.push('Wishlist');
    if ((initial.category || 'furniture') !== (final.category || 'furniture')) changed.push('Section');
    if (initial.itemNumber !== final.itemNumber) changed.push('Number');
  }
  return changed;
}

export function compareInventory(initial: InventoryItem[], final: FinalInventory | undefined,
  plan?: PlanEntry[], manual: Rooms = []) {
  const dimensionsByRoom = new Map(manual.map(room => [clean(room.name),room]));
  const rows = align(prepareInventory(initial).numbered,final,plan ?? []);
  return rows.map(row => {
    const item = row.final || row.initial || row.excluded;
    const piece = row.plan;
    const name = item?.item || piece?.item || 'Unnamed item';
    const changed = differences(row);
    const edits: string[] = [];
    if (row.excluded) edits.push('Removed from Final');
    else if (!row.final && final) edits.push('Missing from Final');
    if (!row.initial && !row.excluded) edits.push('Added after Initial');
    if (plan && !piece && !row.excluded) edits.push('Missing from plan');
    if (row.repeated) edits.push('Review same-name match');
    const disposition = item?.disposition || row.initial?.disposition;
    const moving = !row.excluded && (!disposition || disposition === 'Moving');
    if (piece && !moving) edits.push('Still on plan');
    const category = item?.category ?? (piece ? categoryFor(piece) : 'furniture');
    const furniture = category === 'furniture';
    const assignment = item?.destinationLocation?.trim();
    const layout = piece?.placement;
    const namedRoom = layout?.room || piece?.destination || assignment;
    let unplaced = '';
    let size = '';
    let roomInfo = '';
    let unknown = '';
    if (furniture && (moving || piece)) {
      if (moving && plan && !piece) unplaced = 'Unplaced on plan';
      else if (layout?.status === 'outside') unplaced = 'Outside drawn rooms';
      else if (moving && !namedRoom) unplaced = 'No room assigned';
      if (layout?.status === 'crosses') size = 'Crosses room boundary';
      const recorded = dimensionsByRoom.get(clean(assignment || namedRoom));
      const room = recorded ?? (layout?.room && (!assignment || clean(assignment) === clean(layout.room)) ? layout : undefined);
      const w = inchesOf(room?.width), d = inchesOf(room?.depth);
      const measured = item || piece;
      if (w && d && measured) {
        const { width, depth } = dimensions(measured);
        const label = recorded?.name || layout?.room;
        roomInfo = label + ' · ' + (recorded ? 'measured' : 'plan bounds') + ' ' +
          [w,d].map(v => Number(v.toFixed(1)) + '″').join(' × ');
        if (width && depth) {
          if (Math.max(width,depth) > Math.max(w,d) + 0.051 || Math.min(width,depth) > Math.min(w,d) + 0.051) {
            // A geometrically valid diagonal placement takes precedence over
            // an axis-aligned bounding-box test against the same drawing.
            if (recorded || layout?.status !== 'inside' || changed.includes('Width') || changed.includes('Depth'))
              size = 'Exceeds room dimensions';
          }
        } else if (!size) unknown = 'Missing size';
      } else if (!size && !unplaced) unknown = 'Room size unknown';
    }
    const attention = !!(edits.length || changed.length || unplaced || size || unknown);
    return { ...row, name, changed, edits, unplaced, size, unknown, roomInfo, attention };
  });
}

export type ComparisonRow = ReturnType<typeof compareInventory>[number];
export function rowDetails(row: ComparisonRow, slot: Slot) {
  const item = row[slot];
  if (!item) return;
  const inventory = slot === 'plan' ? undefined : row[slot];
  const room = slot === 'plan' ? row.plan?.placement?.room || row.plan?.destination : inventory?.destinationLocation;
  const details = [
    row.changed.includes('Origin') && 'From ' + (inventory?.originLocation || '—'),
    inventory?.disposition,
    row.changed.includes('Section') && inventory?.category,
    row.changed.includes('Wishlist') && (inventory?.wishlist ? 'On wishlist' : 'Off wishlist'),
    row.changed.includes('Comments') && inventory?.comments,
  ].filter(Boolean);
  return {
    item: [inventory?.itemNumber && '#' + inventory.itemNumber, item.item].filter(Boolean).join(' '),
    measurements:[item.width, item.depth, item.height].map(v => v || '—').join(' × '),
    room, details:inventory ? details.join(' · ') : '',
  };
}
