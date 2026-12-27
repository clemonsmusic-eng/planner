import { useEffect, useState } from 'react';
import { canOpenPage } from '../lib/pageAccess';
import { useApp } from '../store/AppContext';
import type { TabName } from '../types';
import { NAV_DESTINATIONS } from './navDestinations';

const PROJECT_PAGES = [
  { key: 'active', label: 'Active' },
  { key: 'draft', label: 'Draft' },
  { key: 'completed', label: 'Completed' },
  { key: 'archived', label: 'Archived' },
] as const;

export function MainMenuLinks({ onNavigate }: { onNavigate: (tab: TabName) => void }) {
  const { state, dispatch } = useApp();
  const { activeTab, projectListFilter, access: { level } } = state;
  const current = activeTab === 'completed' ? 'completed'
    : activeTab === 'projects' ? (projectListFilter === 'all' ? 'active' : projectListFilter) : null;
  const [expanded, setExpanded] = useState(!!current);

  useEffect(() => {
    if (current) setExpanded(true);
  }, [current]);

  function openPage(key: typeof PROJECT_PAGES[number]['key']) {
    if (key === 'completed') {
      if (canOpenPage(level, 'completed')) onNavigate('completed');
    } else {
      dispatch({ type: 'SET_PROJECT_LIST_FILTER', filter: key });
      onNavigate('projects');
    }
  }

  return (
    <nav aria-label="Main" className="px-2 space-y-0.5">
      {NAV_DESTINATIONS.filter(({ tab }) => canOpenPage(level, tab)).map(({ tab, icon, label }) => {
        const folder = tab === 'projects';
        const selected = folder ? !!current : activeTab === tab;
        return (
          <div key={tab}>
            <button
              type="button"
              aria-expanded={folder ? expanded : undefined}
              aria-current={!folder && selected ? 'page' : undefined}
              onClick={() => folder ? setExpanded((open) => !open) : onNavigate(tab)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 lg:py-2 rounded-xl text-left text-sm font-semibold transition-colors ${selected ? 'bg-teal-50 text-teal-700' : 'text-teal-900 hover:bg-ios-gray-100'}`}
            >
              <span aria-hidden="true" className={selected ? 'text-teal-600' : 'text-ios-gray-500'}>{icon}</span>
              <span className="flex-1">{label}</span>
              {folder && (
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2"
                  className={`w-4 h-4 text-ios-gray-500 transition-transform ${expanded ? 'rotate-180' : ''}`}>
                  <path d="M5 8l5 5 5-5" />
                </svg>
              )}
            </button>
            {folder && expanded && (
              <div className="ml-5 border-l border-ios-gray-200 pl-2 my-1">
                {PROJECT_PAGES.map((page) => {
                  if (page.key === 'completed' && !canOpenPage(level, 'completed')) return null;
                  return (
                    <button type="button" key={page.key} onClick={() => openPage(page.key)}
                      aria-current={page.key === current ? 'page' : undefined}
                      className={`block w-full text-left text-sm font-medium rounded-lg px-3 py-3 lg:py-2 ${page.key === current ? 'text-teal-800 bg-teal-50 font-semibold' : 'text-ios-gray-600 hover:bg-ios-gray-100'}`}>
                      {page.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
