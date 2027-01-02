import { useLayoutEffect, useState } from 'react';
import { TeamRoster } from '../components/TeamRoster';
import { TeamSyncStatus } from '../components/TeamSyncStatus';
import { ToolShortcut } from '../components/ToolShortcut';
import { WEEKLY_STAFFING } from '../components/navDestinations';
import { openTeamDraft, sameRoster } from '../lib/teamDraft';
import { useApp, useUnsavedChanges } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import type { TeamMember } from '../types';

export function TeamPage() {
  const { session, remote } = useAuth();
  const owner = remote ? session?.user.id : 'local';
  return <TeamEditor key={owner} owner={owner} />;
}

function TeamEditor({ owner }: { owner?: string }) {
  const { state, dispatch } = useApp();
  const [recovery] = useState(() => owner ? openTeamDraft(owner) : null);
  const [draft, setDraft] = useState(recovery?.draft ?? null);
  const [restored, setRestored] = useState(!!draft);
  const [draftFailed, setDraftFailed] = useState(false);
  // Until the first edit, always show the latest roster received from sync.
  const members = draft?.edited ?? state.teamMembers;
  const rosterChanged = !!draft && !sameRoster(draft.base, state.teamMembers);

  useLayoutEffect(() => {
    if (draft && recovery) setDraftFailed(!recovery.write(draft));
  }, [draft, recovery]);

  function edit(edited: TeamMember[]) {
    setDraft({ base: draft?.base ?? state.teamMembers, edited });
  }

  function clearDraft() {
    recovery?.write(null);
    setDraft(null);
    setRestored(false);
    setDraftFailed(false);
  }

  function save() {
    if (state.access.level !== 'admin' || rosterChanged || !draft) return false;
    dispatch({ type: 'UPDATE_TEAM_MEMBERS', members });
    clearDraft();
  }
  useUnsavedChanges(!!draft, save, clearDraft);

  function discard() {
    if (confirm('Discard your edits and load the latest team?')) clearDraft();
  }

  return (
    <div className="flex flex-col h-full text-teal-900">
      <header className="bg-white border-b border-ios-gray-200 px-4 pt-[calc(env(safe-area-inset-top)+8px)] pb-2">
        <div className="flex items-center min-h-11 gap-2">
          <h1 className="text-xl font-bold flex-1">Team</h1>
          {draft && <>
            <button type="button" className="min-h-11 px-3 text-sm font-semibold" onClick={discard}>Discard</button>
            <button type="button" onClick={save} disabled={rosterChanged}
              className="bg-teal-700 text-white px-5 rounded-xl text-sm font-semibold min-h-11 disabled:opacity-50">Save</button>
          </>}
        </div>
      </header>
      <TeamSyncStatus dirty={!!draft} />
      {draftFailed && <p role="alert" className="px-4 py-2 text-sm text-amber-900 bg-amber-50">
        Draft recovery unavailable. Keep this window open until you save.
      </p>}
      {restored && !rosterChanged && <p role="status" className="px-4 py-2 text-sm bg-teal-50">
        Unsaved Team edits restored. Review before saving.
      </p>}
      {rosterChanged && <p role="alert" className="px-4 py-3 text-sm bg-amber-50 text-amber-900">
        {restored ? 'Restored edits are based on an older roster.' : 'The team changed while you were editing.'} Saving is paused. Note your changes, then select Discard to load the latest roster.
      </p>}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 pt-4 pb-8 space-y-4">
        <ToolShortcut destination={WEEKLY_STAFFING} />
        <TeamRoster members={members} onChange={edit} />
      </div>
    </div>
  );
}
