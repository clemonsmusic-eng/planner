import type { TabName } from '../types';
import { canOpenTab, type AccessLevel } from './access';

/** Keep menu visibility, routing and access changes on the same permission check. */
export { canOpenTab as canOpenPage };

/** Managers can use staffing and automations from Home without admin access. */
export function menuSection(level: AccessLevel, tab: TabName): TabName {
  switch (tab) {
    case 'completed': return 'projects';
    case 'move-day': return 'calendar';
    case 'staffing': return canOpenTab(level, 'team') ? 'team' : 'home';
    case 'automations': return canOpenTab(level, 'settings') ? 'settings' : 'home';
    default: return tab;
  }
}
