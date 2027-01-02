import { addDays, parseISO } from 'date-fns';
import type { AppState, AutomationRecord, Project, TabName } from '../types';
import { addWorkdays, toISODate } from './dateUtils';
import { normalizeSettings, type RuleGroup } from './automationSettings';
import { buildChecklistView, type ChecklistItemView } from './checklist';
import { contactSummary } from './contacts';
import { dayLabel, lastInteraction, validDate } from './crmRelationships';
import { moveContacts, projectLabel, publishedMoves } from './moveDay';
import { coordinationChecks } from './moveReadiness';
import { projectHours } from './projectHoursReport';
import { phoneHref } from './projectLogistics';
import { buildExternalBookings, reviewedDays } from './staffing';
import { availableOf, usedEverywhere } from './supplies';
import type { OutreachTemplate } from './outreach';

export type Category = 'Coordination' | 'Hours' | 'Schedule' | 'Preparation' | 'Checklist' | 'Messages' | 'CRM' | 'Supplies' | 'Wrap-up' | 'Custom';
export interface Task {
  id: string;
  title: string;
  subject: string;
  detail: string;
  category: Category;
  due: string;
  tab: TabName;
  projectId?: string;
  contactId?: string;
  eventDate?: string;
  moveDayView?: AppState['moveDayView'];
  message?: OutreachTemplate;
  critical?: boolean;
  actionable?: boolean;
  checklist?: ChecklistItemView[];
  closeout?: boolean;
}
export type TaskWithStatus = Task & { status: AutomationRecord['status']; until?: string };
export const shiftDate = (iso: string, offset: number, workdays = false) =>
  toISODate((workdays ? addWorkdays : addDays)(parseISO(iso), offset));
const unique = (days: string[]) => Array.from(new Set(days.filter(validDate))).sort();
const tomorrow = (today: string) => shiftDate(today,1);

export function projectMilestones(p: Project, times: AppState['shiftTimes'], published = publishedMoves([p], times)) {
  const days = p.schedule?.days.filter(d => d.entries.length && validDate(d.date)) ?? [];
  const visits = unique(days.map(d => d.date));
  const move = published.map(v => v.date);
  const phase = (...ids: string[]) => unique(days.filter(d => d.entries.some(e => ids.includes(e.phaseId))).map(d => d.date));
  return {
    'first-visit': phase('phase-1').slice(0,1), 'each-visit': visits,
    'final-pack': phase('phase-4-1','phase-4-2').slice(-1), 'move-day': move,
    'last-shift': visits.slice(-1), target: unique([p.inputs.targetMoveDate]),
  };
}

/** Generated views are side-effect free. Only deliberate actions are stored.
 * A stable project/rule/occurrence key survives retries and calendar reloads. */
export function buildAutomations(state: AppState, today: string): TaskWithStatus[] {
  if (state.access.level === 'team' || !validDate(today)) return [];
  const admin = state.access.level === 'admin';
  const settings = normalizeSettings(state.automationSettings);
  const end = shiftDate(today, settings.horizon);
  const tasks = new Map<string, Task>();
  const records = new Map(state.automationRecords.map(row => [row.id, row]));
  const enabled = (key: RuleGroup) => !settings.disabled.includes(key);
  const add = (task: Task) => {
    if (validDate(task.due) && task.due <= end) tasks.set(task.id, task);
  };
  const projects = state.projects.filter(p => (p.inputs.status ?? 'active') === 'active');
  for (const project of projects) {
    const { id, inputs, schedule, documents } = project;
    const subject = projectLabel(project);
    const published = publishedMoves([project], state.shiftTimes);
    const dates = projectMilestones(project, state.shiftTimes, published);
    const moves = dates['move-day'];
    const last = dates['last-shift'][0];
    const target = dates.target[0];
    const next = moves.find(d => d >= today);
    const expected = next || (!moves.length && target);
    const projectTask = (row: Omit<Task,'subject'|'projectId'>) => add({
      ...row, id:'p/' + id + '/' + row.id, subject, projectId:id,
    });

    if (enabled('planning')) {
      if (!last || (!moves.length && target)) {
        projectTask({ id:'plan/' + (target || 'undated'), category:'Schedule', tab:'schedule', due:today,
          title:last ? 'Review missing move day' : 'Publish a schedule',
          detail:state.scheduleDrafts[id] ? 'A private draft is waiting for review on this device.' :
            last ? 'The plan has a target date but no published move shifts.' : 'The team has no published visits for this project.' });
      }
      if ((!last || last >= today) && !state.teamMembers.some(m => m.id === inputs.projectManagerId)) {
        projectTask({ id:'pm', category:'Schedule', tab:'inputs', due:today, title:'Assign a project manager',
          detail:'No current team member is responsible for this project.' });
      }
    }

    if (enabled('staffing') && schedule) {
      const bookings = buildExternalBookings(projects,id,state.shiftTimes);
      const limit = shiftDate(end, settings.leadDays);
      const days = reviewedDays(schedule.days.filter(d => validDate(d.date)), inputs,state.teamMembers,bookings);
      for (const day of days) {
        if (day.date < today || day.date > limit) continue;
        const open = day.entries.filter(e => !e.assignedMember);
        const conflicts = day.entries.filter(e => e.status === 'conflict');
        const limits = day.entries.filter(e => e.status === 'over-max');
        if (!open.length && !conflicts.length && !limits.length) continue;
        const role = open.map(e => e.role).join(', ');
        const issues = [...new Set([...conflicts,...limits].flatMap(e => e.warnings))];
        projectTask({ id:'crew/' + day.date + '/' + [open.length,conflicts.length,limits.length].join('-'),
          due:shiftDate(day.date,-settings.leadDays), category:'Schedule', eventDate:day.date, tab:'staffing',
          critical: !!(conflicts.length || (open.length && day.date <= tomorrow(today))),
          title:'Check staffing for ' + dayLabel(day.date),
          detail:[role && 'Open roles · ' + role, ...issues].filter(Boolean).join(' · ') || 'Check staffing and weekly hours.' });
      }
    }

    const checklist = buildChecklistView(project, state.checklistTemplate, parseISO(today));
    const remaining = checklist.sections.flatMap(s => s.items).filter(i => !i.done);
    if (enabled('checklist')) {
      const list = remaining.filter(i => i.dueDate && validDate(i.dueDate) && i.dueDate <= end)
        .sort((a,b) => a.dueDate!.localeCompare(b.dueDate!));
      const due = list.filter(i => i.dueDate! <= today).length;
      if (list.length) projectTask({ id:'checklist/' + list[0].dueDate, category:'Checklist', tab:'checklist',
        due:list[0].dueDate!, title:due ? due + (due === 1 ? ' checklist item due' : ' checklist items due') : 'Upcoming checklist',
        detail:list[0].text + (list.length > 1 ? ' · ' + (list.length-1) + ' more' : ''), checklist:list });
    }

    for (const check of coordinationChecks(state, project, today, moves)) {
      if (!enabled(check.group)) continue;
      projectTask({
        id:check.group + '/' + check.key + '/' + check.date, category:'Coordination', eventDate:check.date,
        title:check.title, detail:check.detail, tab:check.destination, moveDayView:check.view,
        critical:check.date <= tomorrow(today), due:shiftDate(check.date,-settings.leadDays),
      });
    }
    const hours = projectHours(project);
    if (enabled('hours') && (hours.scheduledOver || hours.loggedOver)) {
      const excess = [
        hours.scheduledOver && hours.scheduledOver + ' h over on the published schedule',
        hours.loggedOver && hours.loggedOver + ' h over in logged time',
      ].filter(Boolean);
      projectTask({id:'hours/' + [hours.budget, hours.scheduledOver, hours.loggedOver].join('/'),
        title:'Review hours over budget', detail:excess.join(' · '), category:'Hours', tab:'plan', due:today});
    }

    if (expected && expected >= today) {
      const due = shiftDate(expected,-settings.leadDays);
      if (enabled('readiness')) {
        const missing = [
          inputs.moveType !== 'Inbound' && !inputs.originAddress?.trim() && 'origin',
          !inputs.destinationAddress?.trim() && 'destination',
          inputs.community?.trim() && !inputs.roomNumber?.trim() && 'room or apartment',
          !moveContacts(project,state.crmContacts,state.communityGroups,state.crmRelationships).some(c=>c.phones.some(p => phoneHref(p.number))) && 'a project contact phone',
        ].filter(Boolean);
        if (missing.length) projectTask({ id:'details/'+expected, category:'Preparation', due, tab:'inputs',
          title:'Check move details', detail:'Missing ' + missing.join(', '), critical:expected <= tomorrow(today) });
      }
      if (enabled('inventory')) {
        const files = documents?.floorPlans ?? [];
        const final = documents?.finalInventory;
        const source = final?.source;
        const missing = source && !files.some(f => f.id === source.id);
        const revised = source && files.some(f => f.addedAt > (files.find(x=>x.id===source.id)?.addedAt ?? ''));
        if (!files.length || missing || revised) projectTask({ id:'plan-file/'+expected, category:'Preparation', due, tab:'floorplans',
          title:!files.length ? 'Check the floor plan' : 'Review floor plan changes',
          detail:!files.length ? 'No floor plan is attached.' : missing ? 'The final inventory source is no longer attached.' :
            'A newer plan is available. Check the final inventory before replacing any entries.' });
        if (!final?.items?.length) projectTask({ id:'inventory/'+expected, category:'Preparation', due, tab:'furniture',
          title:'Review final inventory', detail:'No final items recorded. Check the initial list and floor plan.' });
      }
    }

    for (const date of moves) {
      if (date === today) projectTask({id:'today/'+date, eventDate:date, category:'Schedule', title:'Move day today',
        due:date, tab:'move-day', detail:'Open routes, crew, contacts and the day’s tasks.' });
      if (!admin || date <= today) continue;
      const reminder = date === tomorrow(today) && enabled('tomorrow');
      if (enabled(reminder ? 'tomorrow' : 'confirmation')) {
        // Re-confirm a same-day time change, without sending one prompt per crew member.
        const windows = published.find(v => v.date === date)!.shifts.map(s => s.start + '-' + s.entries[0].hours);
        const occurrence = date + '/' + [...new Set(windows)].sort().join(',');
        projectTask({id:(reminder ? 'reminder/' : 'confirmation/') + occurrence, category:'Messages', eventDate:date,
          title:reminder ? 'Send tomorrow’s reminder' : 'Confirm the move', detail:'Published move on ' + dayLabel(date),
          tab:'move-day', message:reminder ? 'tomorrow' : 'confirmation', actionable:true,
          due:shiftDate(date,reminder ? -1 : -settings.leadDays) });
      }
    }
    const finalMove = moves[moves.length-1];
    // An isolated consultation isn't evidence that the job has finished.
    const cleanout = schedule?.days.some(d => d.entries.some(e => e.phaseId === 'phase-6'));
    if (enabled('closeout') && last && last < today && (finalMove || (cleanout && (!target || target <= today)))) {
      const warnings = [
        remaining.length && remaining.length + ' open checklist items',
        hours.missing && hours.missing + ' crew members without logged hours',
        state.scheduleDrafts[id] && 'unpublished schedule edits on this device',
      ].filter(Boolean);
      projectTask({id:'closeout/'+last, category:'Wrap-up', title:'Review project completion', due:shiftDate(last,1),
        tab:'plan', closeout:true, eventDate:finalMove || last,
        detail:warnings.join(' · ') || 'Last scheduled work ended on ' + dayLabel(last) + '. Check the plan before completing.'});
    }
    for (const rule of settings.custom) {
      if (!rule.enabled) continue;
      for (const date of dates[rule.anchor]) projectTask({
        id:'custom/'+rule.id+'/'+rule.anchor+'/'+date, category:'Custom', title:rule.title, tab:'plan',
        due:shiftDate(date,rule.offset,rule.workdays), detail:'Based on ' + dayLabel(date), eventDate:date, actionable:true,
      });
    }
  }

  if (admin) {
    // Only projects explicitly completed here retain pending aftercare.
    // Never automatically contact or backfill old directory imports.
    for (const project of state.projects) {
      const archived = project.inputs.status === 'archived';
      if (archived && (project.inputs.fromCompletedHistory || !validDate(project.inputs.completedMoveDate ?? ''))) continue;
      if (!archived && (project.inputs.status ?? 'active') !== 'active') continue;
      const published = projectMilestones(archived
        ? { ...project, inputs:{...project.inputs,status:'active'} } : project, state.shiftTimes)['move-day'];
      const lastMove = published[published.length-1];
      if (!lastMove || lastMove < shiftDate(today,-30) || (archived && project.inputs.completedMoveDate !== lastMove)) continue;
      const post = (days: number, title:string, message: OutreachTemplate) =>
        add({id:'p/'+project.id+'/'+message+'/'+lastMove, subject:projectLabel(project), projectId:project.id,
          title, message, category:'Messages', due:shiftDate(lastMove,days),
          eventDate:lastMove, actionable:true, detail:'After the move on ' + dayLabel(lastMove), tab:'plan'});
      if (enabled('followup') && !project.checklist?.itemStates?.['da-1']?.done) post(1,'Check in with the client','follow-up');
      if (enabled('thanks')) {
        post(2,'Thank the client','thank-you');
        post(7,'Request a review','review');
      }
    }
    const contacts = new Map(state.crmContacts.map(c => [c.id,c]));
    for (const row of state.crmRelationships) {
      const contact = contacts.get(row.id);
      if (!contact || row.status === 'Do not contact') continue;
      const follow = validDate(row.followUpDate);
      const last = lastInteraction(row);
      if (follow ? !enabled('crm') : !enabled('inactivity') || !last || row.status === 'Inactive') continue;
      // Finishing a dated follow-up shouldn't immediately produce a second, stale reminder.
      const reviewed = row.activities?.reduce((d, a) =>
        a.completedFollowUp && validDate(a.date) && a.date > d ? a.date : d, last) ?? last;
      const due = follow ? row.followUpDate : shiftDate(reviewed,settings.staleDays);
      add({id:'c/'+row.id+'/'+(follow ? 'follow/' : 'stale/')+due, category:'CRM', due, tab:'crm', contactId:row.id,
        title:follow ? 'Contact follow-up' : 'Reconnect with this contact', subject:contactSummary(contact), actionable:true,
        detail:follow ? row.followUpNote || 'Scheduled in CRM' : 'Last interaction on ' + dayLabel(last), message:'crm' });
    }

    if (enabled('supplies')) {
      const docs = state.projects.map(p=>p.documents);
      for (const supply of state.supplies) {
        if (!supply.consumable) continue;
        const used = usedEverywhere(docs,supply.id);
        const left = availableOf(supply,used);
        if (left > settings.stockLimit || (!used && !supply.stocked)) continue;
        add({id:'s/'+supply.id+'/'+left, category:'Supplies', tab:'supplies', subject:supply.name, title:'Restock supplies',
          detail:left + ' ' + (supply.unit || 'units') + ' available · ' + used + ' used', due:today, critical:left<=0});
      }
    }
  }

  return [...tasks.values()].map((task):TaskWithStatus => {
    const saved = records.get(task.id);
    const status = saved?.status === 'done' && task.actionable ? 'done' :
      saved?.status === 'snoozed' && saved.until && validDate(saved.until) && saved.until > today && !task.critical ? 'snoozed' : 'open';
    return {...task,status,until:status === 'snoozed' ? saved?.until : undefined};
  }).sort((a,b) => Number(!!b.critical)-Number(!!a.critical) || a.due.localeCompare(b.due) ||
    a.subject.localeCompare(b.subject) || a.title.localeCompare(b.title));
}
