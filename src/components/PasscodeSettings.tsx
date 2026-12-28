import { useState } from 'react';
import { ACCESS_LABELS, GUARDED_LEVELS, type GuardedLevel } from '../lib/access';
import { legacyPasscode, makePasscode } from '../lib/devicePasscodes';
import { useApp } from '../store/AppContext';

export function PasscodeForm({ level, action, onSave, onCancel }: {
  level: GuardedLevel;
  action: string;
  onSave: (code: string) => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      const fields = new FormData(event.currentTarget);
      setBusy(true);
      try {
        const form = event.currentTarget;
        const code = await makePasscode(String(fields.get('new') ?? ''), String(fields.get('confirm') ?? ''));
        if (form.isConnected) onSave(code);
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Unable to set the passcode.');
        setBusy(false);
      }
    }}>
      <p className="text-sm text-teal-900">Choose a private {ACCESS_LABELS[level]} passcode with at least 6 characters.</p>
      {['new', 'confirm'].map((name) => (
        <label key={name} className="block text-xs font-semibold text-teal-800">
          {name === 'new' ? 'New passcode' : 'Confirm passcode'}
          <input name={name} type="password" required autoFocus={name === 'new'}
            autoComplete="new-password" autoCapitalize="none" autoCorrect="off"
            className="mt-1 w-full min-h-[44px] rounded-xl border border-ios-gray-300 bg-white px-3 text-base font-normal text-teal-900" />
        </label>
      ))}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2 text-sm font-semibold">
        <button type="button" disabled={busy} onClick={onCancel}
          className="flex-1 min-h-[44px] rounded-xl border border-ios-gray-300 text-ios-gray-600">
          Cancel
        </button>
        <button type="submit" disabled={busy}
          className="flex-1 min-h-[44px] rounded-xl bg-teal-700 text-white disabled:opacity-50">
          {busy ? 'Saving…' : action}
        </button>
      </div>
    </form>
  );
}

export function PasscodeSettings() {
  const { state: { access }, dispatch } = useApp();
  const [editing, setEditing] = useState<GuardedLevel | null>(null);
  const [saved, setSaved] = useState<GuardedLevel | null>(null);
  if (access.level !== 'admin') return null;
  return (
    <div className="px-4 py-3 space-y-3">
      <p className="text-xs text-ios-gray-600">
        Passcodes apply only to this device. Set them before handing it to a team member.
        You can always switch to Team Member without a passcode.
      </p>
      {GUARDED_LEVELS.map((level) => {
        const stored = access.passcodes[level];
        return (
          <div key={level} className="border-t border-ios-gray-200 pt-3">
            {editing === level ? (
              <PasscodeForm level={level} action="Save passcode" onCancel={() => setEditing(null)}
                onSave={(code) => {
                  dispatch({ type: 'SET_ACCESS', access: { ...access, passcodes: { ...access.passcodes, [level]: code } } });
                  setSaved(level);
                  setEditing(null);
                }} />
            ) : (
              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <div className="text-sm font-semibold text-teal-900">{ACCESS_LABELS[level]}</div>
                  <p role="status" className="text-xs text-ios-gray-600">
                    {saved === level ? 'Passcode saved' : !stored ? 'No passcode set' : legacyPasscode(stored)
                      ? 'Older passcode. Replace any shared default before handing off this device.' : 'Passcode set'}
                  </p>
                </div>
                <button type="button" disabled={!!editing}
                  aria-label={(stored ? 'Change ' : 'Set ') + ACCESS_LABELS[level] + ' passcode'}
                  onClick={() => { setEditing(level); setSaved(null); }}
                  className="min-h-[44px] px-3 text-teal-700 font-semibold text-sm disabled:opacity-50">
                  {stored ? 'Change' : 'Set'}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
