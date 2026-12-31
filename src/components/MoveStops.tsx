import { useState } from 'react';
import { format, isValid, parseISO } from 'date-fns';
import { orderedStops, phoneHref } from '../lib/projectLogistics';
import type { MoveStop, Project } from '../types';

const kinds = ['Storage unit', 'Family', 'Donation', 'Disposal', 'Private seller', 'Pickup', 'Drop-off'];
const field = 'mt-1 block min-h-11 min-w-0 w-full rounded-lg border border-ios-gray-300 px-3 py-2 bg-white text-base font-normal text-teal-950 focus:border-teal-600 focus:ring-2 focus:ring-teal-100 focus:outline-none';
const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 font-semibold text-sm text-teal-800 bg-teal-50 hover:bg-teal-100';

export function StopForm({ initial, project, onSave, onCancel }: {
  initial?: MoveStop;
  project: Project;
  onSave: (value: MoveStop) => void;
  onCancel: () => void;
}) {
  const [stop, setStop] = useState<MoveStop>(() => initial ?? {
    id: crypto.randomUUID(), kind: kinds[0], name: '', address: '', position: 'between',
  });
  const [custom, setCustom] = useState(!kinds.includes(stop.kind));
  const inbound = project.inputs.moveType === 'Inbound';
  const days = [...new Set(project.schedule?.days.filter(day =>
    isValid(parseISO(day.date)) && day.entries.some(e => ['phase-5-1', 'phase-5-2'].includes(e.phaseId)),
  ).map(day => day.date))].sort();
  const [specific, setSpecific] = useState(!!stop.date && !days.includes(stop.date));
  const customDate = specific || (!!stop.date && !days.includes(stop.date));
  const update = (patch: Partial<MoveStop>) => setStop(s => ({ ...s, ...patch }));

  function save() {
    const name = stop.name.trim();
    const kind = stop.kind.trim();
    if (!name || !kind || (customDate && !stop.date)) return;
    onSave({
      ...stop, name, kind, address: stop.address.trim(), unit: stop.unit?.trim() || undefined,
      contactName: stop.contactName?.trim() || undefined, phone: stop.phone?.trim() || undefined,
      time: stop.time?.trim() || undefined, notes: stop.notes?.trim() || undefined, date: stop.date || undefined,
    });
  }

  return (
    <form className="space-y-3 text-sm text-teal-900 font-medium" onSubmit={e => { e.preventDefault(); save(); }}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label>Stop type
          <select className={field} value={custom ? '' : stop.kind} onChange={e => {
            setCustom(!e.target.value);
            update({ kind: e.target.value });
          }}>
            {kinds.map(kind => <option key={kind}>{kind}</option>)}
            <option value="">Custom</option>
          </select>
        </label>
        {custom && <label>Custom stop type
          <input className={field} required pattern=".*\S.*" maxLength={80} placeholder="Auction house"
            value={stop.kind} onChange={e => update({ kind: e.target.value })} />
        </label>}
        <label className={custom ? 'sm:col-span-2' : ''}>Stop name
          <input className={field} required pattern=".*\S.*" maxLength={160} placeholder="Oak Street Storage"
            value={stop.name} onChange={e => update({ name: e.target.value })} />
        </label>
      </div>
      <label className="block">Street address
        <input className={field} autoComplete="off" maxLength={300} placeholder="Address, city, state and ZIP"
          value={stop.address} onChange={e => update({ address: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label>Unit or room
          <input className={field} maxLength={80} value={stop.unit ?? ''} onChange={e => update({ unit: e.target.value })} />
        </label>
        <label>Time window
          <input className={field} maxLength={100} placeholder="10–11 am"
            value={stop.time ?? ''} onChange={e => update({ time: e.target.value })} />
        </label>
      </div>
      <label className="block">Route position
        <select className={field} value={stop.position}
          onChange={e => update({ position: e.target.value as MoveStop['position'] })}>
          {(!inbound || stop.position === 'before') && <option value="before">{inbound ? 'First stop' : 'Before origin'}</option>}
          <option value="between">Before destination</option>
          <option value="after">After destination</option>
        </select>
      </label>
      <label className="block">Move date
        <select className={field} value={customDate ? 'custom' : stop.date ?? ''}
          onChange={e => {
            setSpecific(e.target.value === 'custom');
            update({ date: e.target.value === 'custom' ? '' : e.target.value });
          }}>
          <option value="">All move days</option>
          {days.map(day => <option key={day} value={day}>{format(parseISO(day), 'EEE, MMM d, yyyy')}</option>)}
          <option value="custom">Choose another date</option>
        </select>
      </label>
      {customDate && <div>
        <label className="block">Specific date
          <input type="date" required className={field} value={stop.date ?? ''}
            onChange={e => update({ date: e.target.value })} />
        </label>
        {stop.date && !days.includes(stop.date) && <p className="mt-2 text-xs text-amber-800">No published move on this date. The stop will appear in Move Day if a shift is published for it.</p>}
      </div>}
      <fieldset className="min-w-0 border-t border-ios-gray-200 pt-3">
        <legend className="pr-2 font-semibold text-xs text-teal-700">For project managers and admins</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label>Contact name
            <input className={field} maxLength={120} value={stop.contactName ?? ''}
              onChange={e => update({ contactName: e.target.value })} />
          </label>
          <label>Contact phone
            <input className={field} type="tel" maxLength={60} value={stop.phone ?? ''}
              onChange={e => update({ phone: e.target.value })} />
          </label>
          <label className="sm:col-span-2">Stop instructions
            <textarea className={field} rows={3} maxLength={2000} placeholder="What to pick up or drop off, parking and access details"
              value={stop.notes ?? ''} onChange={e => update({ notes: e.target.value })} />
          </label>
        </div>
      </fieldset>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className={action} onClick={onCancel}>Cancel</button>
        <button type="submit" className="min-h-11 rounded-xl bg-teal-700 text-white px-5 font-semibold hover:bg-teal-800">Save stop</button>
      </div>
    </form>
  );
}

interface Place {
  key: string;
  kind: string;
  name?: string;
  address?: string;
  unit?: string;
  extra?: MoveStop;
}

export function MoveRoute({ project, date, manager }: { project: Project; date: string; manager: boolean }) {
  const { inputs } = project;
  const stops = orderedStops(inputs.extraStops ?? [], date);
  function at(position: MoveStop['position']): Place[] {
    return stops.filter(s => s.position === position).map(s => ({ ...s, key: 'extra-' + s.id, extra: s }));
  }
  const route: Place[] = [
    ...at('before'),
    ...(inputs.moveType === 'Inbound' ? [] : [{ key: 'origin', kind: 'Origin', address: inputs.originAddress }]),
    ...at('between'),
    { key: 'destination', kind: 'Destination', name: inputs.community, address: inputs.destinationAddress, unit: inputs.roomNumber },
    ...at('after'),
  ];
  return (
    <ol className="divide-y divide-ios-gray-200">
      {route.map(({ key, name, address, kind, unit, extra }, i) => {
        const location = address?.trim();
        const phone = manager && extra?.phone?.trim();
        const call = phone ? phoneHref(phone) : undefined;
        const label = extra ? name || kind : kind.toLowerCase();
        return (
          <li key={key} className="px-4 py-3 [overflow-wrap:anywhere]">
            <div className="flex gap-2 items-center">
              {!!stops.length && <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center self-start rounded-full bg-teal-700 text-white text-xs font-semibold">{i + 1}</span>}
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-xs text-teal-700">{kind}</h3>
                {name?.trim() && <p className="font-semibold mt-0.5">{name}</p>}
                {extra?.time && <p className="font-medium text-sm text-teal-700">{extra.time}</p>}
                {unit?.trim() && <p className="inline-block mt-1 rounded-md text-teal-900 bg-teal-50 px-2 py-1 font-semibold text-sm">{extra ? 'Unit' : 'Room'} {unit}</p>}
                <p className="text-sm text-ios-gray-600 mt-1">{location || 'Address unavailable'}</p>
              </div>
              {location && <a className={action} aria-label={'Directions to ' + label}
                href={'https://maps.apple.com/?dirflg=d&daddr=' + encodeURIComponent(location)} target="_blank" rel="noreferrer">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" className="size-5 shrink-0"><path d="M21 3 13 21l-2-8-8-2L21 3Z" /></svg>
                Maps
              </a>}
            </div>
            {manager && extra && <>
              {extra.notes && <p className="whitespace-pre-wrap text-sm mt-2">{extra.notes}</p>}
              {extra.contactName && <p className="font-semibold text-sm mt-2">{extra.contactName}</p>}
              {phone && (call ? <a className={action + ' mt-2 max-w-full'} href={call}
                aria-label={'Call ' + (extra.contactName || label) + ' ' + phone}>Call {phone}</a> :
                <p className="text-sm mt-1">{phone}</p>)}
            </>}
          </li>
        );
      })}
    </ol>
  );
}
