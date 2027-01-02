import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import type { ReminderRule } from '../types';
import { anchors, normalizeSettings, ruleGroups, type RuleGroup } from '../lib/automationSettings';
import { buildAutomations } from '../lib/automations';
import { dayLabel } from '../lib/crmRelationships';

const field = 'block w-full min-w-0 min-h-11 rounded-lg border border-ios-gray-300 bg-white text-base text-teal-950 px-2 py-2 mt-1 font-normal';
const toggle = 'shrink-0 size-5 accent-teal-700';
const digits = [
  ['horizon', 'Look ahead (days)', 1, 90],
  ['leadDays', 'Prepare ahead (days)', 1, 60],
  ['staleDays', 'Days since contact', 1, 365],
  ['stockLimit', 'Low stock at or below', 0, 9999],
] as const;
const groups: [string, RuleGroup[]][] = [
  ['Scheduling & readiness', ['planning', 'staffing', 'checklist', 'readiness', 'inventory', 'supplies']],
  ['Move coordination', ['coordinators', 'contractors', 'stops']],
  ['Client messages', ['confirmation', 'tomorrow', 'followup', 'thanks']],
  ['Relationships & wrap-up', ['crm', 'inactivity', 'hours', 'closeout']],
];

function RuleEditor({ rule, change, remove }: {
  rule: ReminderRule; change: (values: Partial<ReminderRule>) => void; remove: () => void;
}) {
  const [side, setSide] = useState(rule.offset > 0 ? 1 : -1);
  return (
    <fieldset className="space-y-2 bg-ios-gray-100 rounded-xl p-3 min-w-0">
      <div className="flex justify-between items-center">
        <label className="flex gap-2 items-center min-h-10"><input className={toggle} type="checkbox" checked={rule.enabled}
          onChange={e => change({ enabled: e.target.checked })} />Enabled</label>
        <button type="button" className="text-red-700 min-h-10 px-2" onClick={remove}>Remove</button>
      </div>
      <label className="block">Reminder
        <input className={field} value={rule.title} required pattern=".*\S.*" maxLength={140}
          data-reminder={rule.id} placeholder="Reserve the elevator" onChange={e => change({ title: e.target.value })} />
      </label>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] sm:grid-cols-[1fr_1fr_2fr] gap-2">
        <label>Days<input type="number" inputMode="numeric" className={field} required min={0} max={365}
          value={Number.isNaN(rule.offset) ? '' : Math.abs(rule.offset)}
          onChange={e => change({ offset: e.target.valueAsNumber * side })} /></label>
        <label>Timing<select className={field} value={side} onChange={e => {
          const dir = Number(e.target.value);
          setSide(dir);
          change({ offset: Math.abs(rule.offset) * dir });
        }}><option value={-1}>Before</option><option value={1}>After</option></select></label>
        <label className="col-span-2 sm:col-span-1">Based on<select className={field} value={rule.anchor}
          onChange={e => change({ anchor: e.target.value as ReminderRule['anchor'] })}>
          {Object.entries(anchors).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
      <label className="flex gap-2 items-center min-h-11"><input type="checkbox" className={toggle} checked={rule.workdays}
        onChange={e => change({ workdays: e.target.checked })} />Count weekdays only</label>
    </fieldset>
  );
}

export function AutomationRules({ today, onClose }: { today: string; onClose: () => void }) {
  const { state, updateAutomationSettings } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const original = useRef(JSON.stringify(state.automationSettings));
  const [draft, setDraft] = useState(() => normalizeSettings(state.automationSettings));
  const changed = original.current !== JSON.stringify(state.automationSettings);
  const preview = useDeferredValue(draft);
  const open = useMemo(() => buildAutomations({ ...state, automationSettings: preview }, today)
    .filter(t => t.status === 'open'), [state, preview, today]);
  const due = open.filter(t => t.due <= today || t.critical);
  const activeRules = Object.keys(ruleGroups).filter(k => !draft.disabled.includes(k)).length;
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  function dismiss() {
    if (JSON.stringify(draft) === original.current || window.confirm('Discard unsaved rule changes?')) onClose();
  }
  return (
    <dialog ref={dialog} aria-labelledby="rules-heading" onCancel={e => { e.preventDefault(); dismiss(); }}
      className="w-[min(95vw,670px)] max-w-none max-h-[91dvh] rounded-2xl text-teal-950 p-0 backdrop:bg-black/40">
      <form className="flex flex-col max-h-[91dvh] text-sm" onSubmit={e => {
        e.preventDefault();
        if (changed) return;
        updateAutomationSettings(draft);
        onClose();
      }}>
        <header className="p-4 sm:px-6 border-b border-ios-gray-200">
          <h2 id="rules-heading" className="text-lg font-display font-semibold">Automation rules</h2>
          <p className="text-xs text-ios-gray-600">Applies to all projects. Messages always require your review.</p>
        </header>
        <div className="overflow-y-auto overscroll-contain p-4 sm:px-6 space-y-5">
          <section className="space-y-2">
            <h3 className="font-semibold">Custom reminders</h3>
            <p className="text-xs text-ios-gray-600">Choose a published visit or target date. Use 0 for the same day. Weekdays exclude weekends.</p>
            {draft.custom.map(rule => (
              <RuleEditor key={rule.id} rule={rule}
                change={patch => setDraft(d => ({ ...d, custom: d.custom.map(r => r.id === rule.id ? { ...r, ...patch } : r) }))}
                remove={() => {
                  if (rule.title.trim() && !window.confirm('Remove this reminder for all projects when you save?')) return;
                  setDraft(d => ({ ...d, custom: d.custom.filter(r => r.id !== rule.id) }));
                }} />
            ))}
            <button type="button" className="rounded-lg min-h-11 w-full font-semibold bg-teal-50 text-teal-800 hover:bg-teal-100"
              onClick={() => {
                const id = crypto.randomUUID();
                setDraft(d => ({ ...d, custom: [...d.custom, { id, title: '', enabled: true, anchor: 'move-day', offset: -2, workdays: false }] }));
                requestAnimationFrame(() => dialog.current?.querySelector<HTMLInputElement>('[data-reminder="' + id + '"]')?.focus());
              }}>+ Add reminder</button>
          </section>
          <section>
            <h3 className="font-semibold mb-2">Timing & thresholds</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              {digits.map(([key, label, min, max]) => (
                <label key={key}>{label}<input type="number" inputMode="numeric" min={min} max={max} required className={field}
                  value={Number.isNaN(draft[key]) ? '' : draft[key]}
                  onChange={e => setDraft({ ...draft, [key]: e.target.valueAsNumber })} /></label>
              ))}
            </div>
            <p className="mt-2 text-xs text-ios-gray-600">Preparation covers staffing, move details, inventory and confirmations. Look ahead includes future due dates.</p>
          </section>
          {groups.map(([title, keys]) => (
            <section key={title}>
              <h3 className="font-semibold">{title}</h3>
              {title === 'Client messages' && <p className="mt-1 mb-2 text-xs text-ios-gray-600">Check in 1 day after the last move, send thanks after 2 days and ask for a review after 7 days. These prompts expire after 30 days.</p>}
              {keys.map(key => (
                <label key={key} className="flex items-center justify-between gap-3 min-h-11 py-2 border-b border-ios-gray-100">
                  {ruleGroups[key]}<input type="checkbox" className={toggle} checked={!draft.disabled.includes(key)}
                    onChange={e => setDraft({ ...draft, disabled: e.target.checked ? draft.disabled.filter(v => v !== key) : [...draft.disabled, key] })} />
                </label>
              ))}
            </section>
          ))}
          <details className="bg-teal-50 rounded-lg px-3 py-2">
            <summary className="cursor-pointer py-2 font-medium">Preview the first five open items</summary>
            {open.slice(0,5).map(t => <p key={t.id} className="text-xs py-1 break-words">{dayLabel(t.due)} · {t.subject} · {t.title}</p>)}
            {!open.length && <p>No open items</p>}
          </details>
        </div>
        <footer className="border-t border-ios-gray-200 p-3 sm:px-6">
          {changed ? <p role="alert" className="text-red-700 mb-2">Rules changed on another device. Reopen to review before saving.</p> :
            <p aria-live="polite" className="text-xs text-teal-800 mb-2">Preview · {activeRules} built-in rules on · {due.length} need attention · {open.length - due.length} upcoming</p>}
          <div className="flex gap-2 justify-end">
            <button type="button" className="px-4 min-h-11 font-semibold" onClick={dismiss}>Cancel</button>
            <button className="rounded-lg px-5 min-h-11 bg-teal-800 text-white font-semibold disabled:opacity-50" disabled={changed}>Save rules</button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
