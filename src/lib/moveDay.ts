import { isValid, parseISO } from 'date-fns';
import { buildChecklistView, EMPTY_ITEM_STATE, normalizeChecklist } from './checklist';
import { resolveContact } from './contacts';
import { projectCommunity, communityMembers } from './communities';
import { shiftTimeRange } from './dateUtils';
import { defaultStartFor, startTimeLookup } from './shiftStartTimes';
import type { ChecklistTemplateSection, CommunityGroup, CrmRelationship, CrmContact, Project, ProjectChecklist, ScheduleEntry, ShiftTimeSettings } from '../types';

export const projectLabel = (p: Project) => p.inputs.clientName?.trim() || p.inputs.projectName?.trim() || 'Untitled project';
const isMove = (e: ScheduleEntry) => e.phaseId === 'phase-5-1' || e.phaseId === 'phase-5-2';

export interface MoveShift {
  key: string;
  start: string;
  range: string;
  note: string;
  entries: ScheduleEntry[];
}
export interface MoveVisit {
  project: Project;
  date: string;
  shifts: MoveShift[];
}

/** Index actual published Move Day assignments, including open positions. A
 * planning target by itself is never evidence that a crew has been booked. */
export function publishedMoves(projects: Project[], times: ShiftTimeSettings) {
  const moves: MoveVisit[] = [];
  for (const project of projects) {
    if ((project.inputs.status ?? 'active') !== 'active' || !project.schedule) continue;
    const startOf = startTimeLookup(project.inputs);
    const days = new Map<string, Map<string, MoveShift>>();
    for (const { date, entries } of project.schedule.days) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValid(parseISO(date))) continue;
      for (const e of entries) {
        if (!isMove(e)) continue;
        const shifts = days.get(date) ?? new Map<string, MoveShift>();
        days.set(date, shifts);
        const start = startOf(e.phaseId, date) || defaultStartFor(e.shift, times);
        const key = [e.phaseId, e.shiftId, e.shift, start, e.hours].join('/');
        const slot = shifts.get(key) ?? {
          key, start, range: shiftTimeRange(e.shift, e.hours, times, start),
          note: project.inputs.shiftNotes?.find(n => n.date === date && n.phaseId === e.phaseId)?.note || '',
          entries: [],
        };
        slot.entries.push(e);
        shifts.set(key, slot);
      }
    }
    for (const [date, groups] of days) {
      const shifts = [...groups.values()].sort((a, b) => a.start.localeCompare(b.start));
      moves.push({ project, date, shifts });
    }
  }
  return moves.sort((a, b) => a.date.localeCompare(b.date) || a.shifts[0].start.localeCompare(b.shifts[0].start)
    || projectLabel(a.project).localeCompare(projectLabel(b.project)));
}

export function preferredVisit(moves: MoveVisit[], projectId: string | null, today: string, date?: string) {
  const choices = projectId ? moves.filter(m => m.project.id === projectId) : moves;
  if (date) return choices.find(m => m.date === date);
  return choices.find(m => m.date >= today) ?? choices[choices.length - 1];
}

/** Resolve only intentionally linked project contacts, never the full community directory. */
export function moveContacts(project: Project, crm: CrmContact[], groups: CommunityGroup[] = [], relationships: CrmRelationship[] = []) {
  // The community panel already shows the office and its current members.
  // Keep project-only contacts even when they have a similar name.
  const blocked = new Set(relationships.filter(r => r.status === 'Do not contact').map(r => r.id));
  const office = projectCommunity(project.inputs, crm);
  const displayed = new Set(office ? communityMembers(office, crm, groups.find(g => g.id === office.id))
    .map(m => m.contact.id) : []);
  return (project.inputs.contacts ?? []).flatMap(row => {
    if (row.crmId && displayed.has(row.crmId)) return [];
    const { details, missing } = resolveContact(row, crm);
    if (missing) return [];
    const numbers = new Map<string, { label: string; number: string; href: string }>();
    const restricted = !!row.crmId && blocked.has(row.crmId);
    for (const [label, number] of [['Cell', details.cellPhone], ['Work', details.workPhone]]) {
      if (restricted) break;
      const dial = number?.split(/(?:ext\.?|x)\s*\d+$/i)[0].replace(/\D/g, '');
      if (dial && !numbers.has(dial)) {
        numbers.set(dial, { label, number, href: 'tel:' + (number.trim().startsWith('+') ? '+' : '') + dial });
      }
    }
    return [{ id: row.id, restricted, name: details.name, company: details.company, type: details.contactType, phones: [...numbers.values()] }];
  });
}

const ISSUE_GROUP = 'Move day issues';

export function moveTasks(project: Project, template: ChecklistTemplateSection[], date: string) {
  const sections = buildChecklistView(project, template).sections;
  const groups = sections.flatMap(section => section.groups.map(group => ({
    name: group.name || section.name,
    items: group.items.filter(item => item.dueDate === date),
  }))).filter(group => group.items.length);
  groups.sort((a, b) => Number(b.name === ISSUE_GROUP) - Number(a.name === ISSUE_GROUP));
  const items = groups.flatMap(g => g.items);
  const sectionId = sections.find(s => s.id === 'sec-moveday')?.id
    ?? sections.find(s => s.items.some(i => i.anchor === 'move-day'))?.id
    ?? sections[0]?.id;
  return { groups, sectionId, total: items.length, done: items.filter(item => item.done).length };
}

/** An issue is an ordinary project checklist item. Pin it to the date reported
 * so changing the schedule later doesn't silently move it to another day. */
export function recordMoveIssue(project: Project, sectionId: string, date: string, text: string, id: string): ProjectChecklist {
  const checklist = normalizeChecklist(project.checklist);
  if (!text.trim() || !sectionId || checklist.itemStates[id] || checklist.customItems.some(item => item.id === id)) return checklist;
  return {
    ...checklist,
    customItems: [...checklist.customItems, {
      id, sectionId, text: text.trim(), group: ISSUE_GROUP, owner: 'PM',
      anchor: 'move-day', offsetDays: 0, offsetMode: 'calendar',
    }],
    itemStates: { ...checklist.itemStates, [id]: { ...EMPTY_ITEM_STATE, dueDateOverride: date } },
  };
}
