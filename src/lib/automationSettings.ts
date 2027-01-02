import type { AutomationSettings, ReminderRule } from '../types';

export const ruleGroups = {
  planning: 'Missing schedule or project manager',
  staffing: 'Open roles, conflicts and weekly limits',
  checklist: 'Due and overdue checklist items',
  readiness: 'Addresses, room numbers and contact phones',
  coordinators: 'Community coordinators and phone numbers',
  contractors: 'Contractor confirmations and primary contacts',
  stops: 'Extra stop addresses and move dates',
  hours: 'Published or logged hours over budget',
  inventory: 'Missing or outdated floor plans and final inventory',
  supplies: 'Low supplies and shortages',
  confirmation: 'Confirm upcoming moves',
  tomorrow: 'Day-before move reminders',
  followup: 'Check in after the move',
  thanks: 'Thank-you notes and review requests',
  crm: 'Scheduled CRM follow-ups',
  inactivity: 'Contacts needing attention',
  closeout: 'Review finished projects for completion',
};
export type RuleGroup = keyof typeof ruleGroups;
export const anchors = {
  'first-visit': 'First visit', 'each-visit': 'Each visit day', 'final-pack': 'Final pack',
  'move-day': 'Each move day', 'last-shift': 'Last scheduled day', target: 'Target move date',
};
export const defaults: AutomationSettings = {
  disabled: [], leadDays: 7, horizon: 14, staleDays: 30, stockLimit: 3, custom: [],
};

export function normalizeSettings(raw?: Partial<AutomationSettings> | null): AutomationSettings {
  const number = (n: unknown, fallback: number, max: number, min = 1) =>
    typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  const custom: ReminderRule[] = [];
  if (Array.isArray(raw?.custom)) {
    for (const rule of raw.custom) {
      if (typeof rule?.id !== 'string' || !rule.id || typeof rule.title !== 'string' || !rule.title.trim()
        || !Object.prototype.hasOwnProperty.call(anchors, rule.anchor) || custom.some(r => r.id === rule.id)) continue;
      custom.push({ id:rule.id, title:rule.title.trim(), anchor:rule.anchor, offset:number(rule.offset,0,365,-365),
        enabled:rule.enabled !== false, workdays:!!rule.workdays });
    }
  }
  return {
    disabled: Array.isArray(raw?.disabled) ? raw.disabled.filter(k => typeof k === 'string') : [],
    leadDays: number(raw?.leadDays, defaults.leadDays, 60),
    horizon: number(raw?.horizon, defaults.horizon, 90),
    staleDays: number(raw?.staleDays, defaults.staleDays, 365),
    stockLimit: number(raw?.stockLimit, defaults.stockLimit, 9999, 0),
    custom,
  };
}
