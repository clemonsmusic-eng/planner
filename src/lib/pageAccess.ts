import { canOpenTab, type AccessLevel } from './access';
import type { TabName } from '../types';

/** Use the same check for menu visibility, page rendering and changes of role. */
export function canOpenPage(level: AccessLevel, tab: TabName): boolean {
  return tab === 'team' ? level === 'admin' : canOpenTab(level, tab);
}
