import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../store/AppContext';
import { supabase } from '../lib/supabase';
import { teamMembers } from '../lib/sync/entities';
import { isAdopted } from '../lib/sync/engine';
import { errorSummary } from '../lib/sync/errors';
import { teamDifferences } from '../lib/teamComparison';
import type { TeamMember } from '../types';

type SharedMember = { member: TeamMember; version: string; position: number };

/** Recover a local change without adopting a whole database in either direction. */
export function ReviewLocalTeam({ onClose }: { onClose: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const { state } = useApp();
  const [server, setServer] = useState<SharedMember[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [memberId, setMemberId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  useLayoutEffect(() => {
    const ref = modal.current!;
    ref.showModal();
    return () => ref.close();
  }, []);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.from('team_members').select('*').order('sort_order', { ascending: true }).then(({ data, error }) => {
      if (!active) return;
      if (error || !data) setError(errorSummary(error));
      else setServer(data.map((row) => ({ member: teamMembers.fromRow(row), version: row.updated_at, position: row.sort_order })));
    });
    return () => { active = false; };
  }, []);

  const local = state.teamMembers.find((m) => m.id === memberId);
  const shared = server?.find((row) => row.member.id === memberId);
  const changes = local && shared ? teamDifferences(local, shared.member) : [];
  const chosen = changes.filter((change) => selected.includes(change.key));
  async function send() {
    if (!supabase || !local || !shared?.version || busy || !chosen.length || state.access.level !== 'admin' || isAdopted()) return;
    setBusy(true);
    setError('');
    setSent('');
    const merged = { ...shared.member };
    for (const change of chosen) change.apply(merged);
    const before = teamMembers.toRow(shared.member, shared.position);
    const after = teamMembers.toRow(merged, shared.position);
    const patch = Object.fromEntries(Object.entries(after).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(before[key])));
    try {
      const { data, error } = await supabase.from('team_members').update(patch)
        .eq('id', local.id).eq('updated_at', shared.version).select('*').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('This member changed during review. Close and reopen to compare again.');
      const saved = { member: teamMembers.fromRow(data), version: data.updated_at, position: data.sort_order };
      setServer((rows) => rows?.map((m) => m.member.id === local.id ? saved : m));
      setSelected([]);
      setSent('Selected changes sent to the shared roster. This device is still unjoined.');
    } catch (e) {
      setError(errorSummary(e));
    } finally { setBusy(false); }
  }

  return (
    <dialog ref={modal} aria-labelledby="review-team-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className="w-[94vw] max-w-lg rounded-2xl p-0 text-teal-900 backdrop:bg-black/40">
      <div className="flex flex-col max-h-[90dvh]">
        <header className="p-4 border-b border-ios-gray-200">
          <h2 id="review-team-title" className="text-xl font-semibold">Review local Team edits</h2>
          <p className="mt-1 text-sm">Select the fields to send for one existing member. Projects and other members stay unchanged.</p>
        </header>
        <div className="flex-1 overflow-y-auto space-y-3 text-sm p-4">
          {server ? <label className="block">Team member
            <select disabled={busy} className="w-full rounded-lg border border-ios-gray-300 px-2 mt-1 min-h-[44px] bg-white"
              value={memberId} onChange={(e) => { setMemberId(e.target.value); setSelected([]); setSent(''); setError(''); }}>
              <option value="">Choose a member</option>
              {state.teamMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label> : !error && <p>Checking the shared roster…</p>}
          {local && !shared && <p>No matching ID in the shared roster. No changes have been sent.</p>}
          {shared && !changes.length && <p>These details match.</p>}
          {changes.map((change) => <label key={change.key} className="block border-t border-ios-gray-200 pt-3 break-words">
            <span className="flex gap-2 items-center font-semibold">
              <input type="checkbox" className="accent-teal-700 size-5 shrink-0" disabled={busy}
                checked={selected.includes(change.key)} onChange={(event) => setSelected(event.target.checked
                  ? [...selected, change.key] : selected.filter((key) => key !== change.key))} />
              {change.label}
            </span>
            <span className="mt-1 block text-ios-gray-600">Shared · {change.shared}</span>
            <span className="block text-teal-800">This device · {change.local}</span>
          </label>)}
          {sent && <p role="status" className="text-teal-800">{sent}</p>}
          {error && <p role="alert" className="text-red-700">{error}</p>}
        </div>
        <footer className="p-4 border-t flex gap-2 text-sm font-semibold">
          <button disabled={busy} onClick={onClose} className="px-4 py-3 rounded-lg bg-ios-gray-100">Close</button>
          <button disabled={busy || !chosen.length} onClick={send} className="flex-1 rounded-lg px-3 py-3 bg-teal-700 text-white disabled:opacity-50">
            {busy ? 'Sending…' : 'Send selected changes'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
