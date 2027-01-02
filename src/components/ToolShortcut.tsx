import { canOpenPage, menuSection } from '../lib/pageAccess';
import { useApp } from '../store/AppContext';
import type { Destination } from './navDestinations';

export function ToolShortcut({ destination }: { destination: Destination }) {
  const { state, dispatch } = useApp();
  const { tab, icon, label, hint } = destination;
  const level = state.access.level;
  if (!canOpenPage(level, tab) || menuSection(level, tab) !== state.activeTab) return null;

  return (
    <button type="button" aria-label={label} onClick={() => dispatch({ type: 'SET_ACTIVE_TAB', tab })}
      className="w-full flex items-center gap-3 bg-white border border-ios-gray-200 rounded-2xl shadow-sm px-4 py-3 text-left text-teal-900 hover:border-teal-400 active:bg-teal-50">
      <span className="flex shrink-0 items-center justify-center size-10 rounded-xl bg-teal-50 text-teal-700" aria-hidden="true">
        {icon}
      </span>
      <span className="flex-1">
        <span className="block font-bold">{label}</span>
        <span className="block text-xs text-ios-gray-600 mt-0.5">{hint}</span>
      </span>
      <svg aria-hidden="true" className="size-4 shrink-0 text-teal-700" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="m7 4 6 6-6 6" />
      </svg>
    </button>
  );
}
