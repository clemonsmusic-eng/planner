import { useEffect, useRef, useState } from 'react';
import { PasscodeForm } from './PasscodeSettings';
import { legacyPasscode, verifyPasscode } from '../lib/devicePasscodes';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { ACCESS_LEVELS, ACCESS_LABELS, RANK, isStepUp, type AccessLevel } from '../lib/access';

/**
 * Choosing the level this device works at.
 *
 * Stepping *down* is always allowed — handing a phone to a mover should never
 * need a code. Stepping back up asks for proof, because by then the person
 * holding the device may not be the person who put it down.
 *
 * What counts as proof depends on the build. With accounts, it is the password
 * of whoever is signed in, and the account's role is a hard ceiling nothing on
 * the device can argue with. Without them, it is the level's passcode from
 * Settings, which is the older behaviour and still what a standalone install
 * gets.
 */
export function AccessSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch, confirmLeave } = useApp();
  const { level, passcodes } = state.access;
  const { remote, ceiling, profile, session, signOut, verifyPassword } = useAuth();

  const [pending, setPending] = useState<AccessLevel | null>(null);
  const [entry, setEntry] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function choose(next: AccessLevel) {
    if (next === level) return onClose();
    // Above the account's role is not a locked door, it is a level this person
    // does not have. Nothing to enter.
    if (remote && RANK[next] > RANK[ceiling]) return;
    if (!remote && next === 'pm' && !passcodes.pm && isStepUp(level, next)) return;
    if (isStepUp(level, next)) {
      setPending(next);
      setEntry('');
      setError(null);
      return;
    }
    dispatch({ type: 'SET_ACCESS', access: { level: next, passcodes } });
    onClose();
  }

  async function confirm() {
    if (busy || !pending || pending === 'team') return;
    setBusy(true);
    try {
      const ok = remote ? await verifyPassword(entry) : await verifyPasscode(passcodes[pending], entry);
      if (!active.current) return;
      if (!ok) {
        setError(remote ? 'That password does not match this account.' : 'That passcode does not match.');
        return;
      }
      dispatch({ type: 'SET_ACCESS', access: { level: pending, passcodes } });
      onClose();
    } catch {
      setError('Unable to verify access. Please try again.');
    } finally {
      if (active.current) setBusy(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-black/40" onClick={onClose} />
      <div
        className="fixed bottom-0 left-0 right-0 lg:inset-auto lg:top-1/2 lg:left-1/2 lg:-translate-x-1/2 lg:-translate-y-1/2 lg:w-full lg:max-w-md z-[61] bg-white rounded-t-2xl lg:rounded-2xl shadow-xl px-4 pt-5 pb-[calc(env(safe-area-inset-bottom)+68px)] lg:pb-[calc(env(safe-area-inset-bottom)+20px)] max-h-[85vh] overflow-y-auto"
      >
        <h3 className="font-bold text-teal-900 mb-1">Access Level</h3>
        <p className="text-xs text-ios-gray-500 mb-4">
          Sets what this device can reach. It is remembered here until it is changed.
        </p>

        {remote && (
          <div className="mb-4 rounded-xl bg-ios-gray-50 border border-ios-gray-200 px-3 py-2.5">
            <p className="text-xs text-ios-gray-500">Signed in as</p>
            <p className="text-sm font-semibold text-teal-900 truncate">
              {profile?.full_name || session?.user.email}
            </p>
            <p className="text-xs text-ios-gray-600">
              {ACCESS_LABELS[ceiling]}
              {level !== ceiling && ` · working as ${ACCESS_LABELS[level]}`}
            </p>
          </div>
        )}

        {!remote && pending === 'admin' && !passcodes.admin ? (
          <PasscodeForm level="admin" action="Set up Admin" onCancel={() => setPending(null)}
            onSave={(code) => {
              dispatch({ type: 'SET_ACCESS', access: { level: 'admin', passcodes: { ...passcodes, admin: code } } });
              onClose();
            }} />
        ) : pending ? (
          <div className="space-y-3">
            <p className="text-sm text-teal-900">
              {remote
                ? `Enter your account password to work as ${ACCESS_LABELS[pending]}.`
                : `Enter the passcode for ${ACCESS_LABELS[pending]}.`}
            </p>
            {!remote && pending !== 'team' && legacyPasscode(passcodes[pending]) && (
              <p className="text-xs text-amber-800">
                This device uses an older passcode. Have an admin replace any shared default in Settings → Passcodes.
              </p>
            )}
            <input
              type="password"
              autoFocus
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete={remote ? 'current-password' : 'off'}
              value={entry}
              onChange={(e) => { setEntry(e.target.value); setError(null); }}
              onKeyDown={(e) => e.key === 'Enter' && confirm()}
              aria-label={remote ? 'Account password' : 'Passcode'}
              className="w-full min-h-[44px] rounded-xl border border-ios-gray-300 bg-white px-3 text-base text-teal-900"
            />
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex gap-3">
              <button
                disabled={busy}
                onClick={() => setPending(null)}
                className="flex-1 py-3 rounded-xl border border-ios-gray-300 text-ios-gray-600 font-semibold"
              >
                Back
              </button>
              <button
                onClick={confirm}
                disabled={busy}
                className="flex-1 py-3 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-50"
              >
                {busy ? 'Checking…' : 'Unlock'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              {ACCESS_LEVELS.map((option) => {
                const beyond = remote && RANK[option.level] > RANK[ceiling];
                const unavailable = !remote && option.level === 'pm' && !passcodes.pm && isStepUp(level, 'pm');
                return (
                  <button
                    key={option.level}
                    onClick={() => choose(option.level)}
                    disabled={beyond || unavailable}
                    className={`w-full text-left rounded-xl border px-4 py-3 ${
                      option.level === level
                        ? 'border-teal-500 bg-teal-50'
                        : beyond || unavailable
                        ? 'border-ios-gray-200 opacity-45'
                        : 'border-ios-gray-200 active:bg-ios-gray-50 lg:hover:bg-ios-gray-50'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-teal-900">{option.label}</span>
                      {option.level === level && (
                        <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-teal-600 text-white">
                          Current
                        </span>
                      )}
                      {beyond && (
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-ios-gray-500 ml-auto">
                          Not on your account
                        </span>
                      )}
                      {!remote && option.level === 'admin' && !passcodes.admin && level !== 'admin' && (
                        <span className="text-xs text-teal-700 ml-auto">Set up</span>
                      )}
                      {unavailable && <span className="text-xs ml-auto">Set up in Settings</span>}
                      {!unavailable && !beyond && RANK[option.level] > RANK[level] && (
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5 text-ios-gray-400 ml-auto">
                          <path fillRule="evenodd" d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z" clipRule="evenodd" />
                        </svg>
                      )}
                    </div>
                    <p className="text-xs text-ios-gray-600 mt-0.5">{option.blurb}</p>
                  </button>
                );
              })}
            </div>

            {remote ? (
              <>
                <p className="text-[11px] text-ios-gray-500 mt-4 leading-snug">
                  Dropping to a lower level is free, so a device can be handed over mid-job. Coming
                  back up asks for your password. Your account's level is set by an admin and is the
                  most this device can reach.
                </p>
                <button
                  onClick={() => { onClose(); confirmLeave(() => { void signOut(); }); }}
                  className="mt-4 w-full min-h-[44px] rounded-xl border border-ios-gray-300 text-ios-gray-700 font-semibold"
                >
                  Sign Out
                </button>
              </>
            ) : (
              /*
                Said plainly rather than implied: with no accounts configured
                this is a working mode on a shared device, not a login.
              */
              <p className="text-[11px] text-ios-gray-500 mt-4 leading-snug">
                Device levels control which tools are visible. Anyone with access to this browser
                can still reach local data. {!passcodes.admin
                  ? 'The owner should set up Admin first, then set a Project Manager passcode in Settings.'
                  : 'An admin can change passcodes in Settings.'}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
