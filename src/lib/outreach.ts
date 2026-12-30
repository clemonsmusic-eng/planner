import { addDays, format, parseISO } from 'date-fns';
import type { ContactDetails, CrmContact, Project, ShiftTimeSettings } from '../types';
import { contactSummary, resolveContact } from './contacts';
import { toISODate } from './dateUtils';
import { publishedMoves } from './moveDay';

export type OutreachTemplate = 'confirmation' | 'tomorrow' | 'follow-up' | 'thank-you' | 'review' | 'crm';
export type OutreachChannel = 'email' | 'sms';
export const outreachLabels: Record<OutreachTemplate, string> = {
  confirmation: 'Move confirmation',
  tomorrow: 'Move reminder',
  'follow-up': 'After the move',
  'thank-you': 'Thank-you note',
  review: 'Review request',
  crm: 'Contact follow-up',
};

const oneLine = (value?: string) => value?.replace(/\s+/g, ' ').trim() || '';
const dayLabel = (date: string) => format(parseISO(date), 'EEEE, MMMM d, yyyy');

/** Only expose dates and times from the same published visits as Move Day. */
export function publishedMoveWindows(project: Project | undefined, times: ShiftTimeSettings) {
  return publishedMoves(project ? [project] : [], times).map(({ date, shifts }) => ({
    date,
    times: [...new Set(shifts.filter(s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s.start)).map(s => s.range))],
  }));
}

interface OutreachOptions {
  template: OutreachTemplate;
  project?: Project;
  recipientName?: string;
  date?: string;
  today?: string;
  shiftTimes: ShiftTimeSettings;
}

/** Use published visits only. An internal target, crew notes and contact history
 * must never become part of client-facing text. */
export function outreachDraft({ template, project, recipientName, date, today = toISODate(new Date()), shiftTimes }: OutreachOptions) {
  const name = oneLine(recipientName) || (template !== 'crm' && oneLine(project?.inputs.clientName));
  const hello = name ? 'Hello ' + name + ',' : 'Hello,';
  const finish = (subject: string, message: string, warning = '') => ({
    subject, body: [hello, message, 'Smooth Transitions'].join('\n\n'), warning,
  });
  switch (template) {
    case 'crm':
      return finish('Checking in from Smooth Transitions',
        'I wanted to follow up and see how we can help. Would you have a few minutes for a call this week?');
    case 'follow-up':
      return finish('How are you settling in?',
        'How are things going after the move? If anything still needs attention, please let us know so we can help.');
    case 'thank-you':
      return finish('Thank you for choosing Smooth Transitions',
        'Thank you for trusting our team with your move. We hope you feel at home in your new space.');
    case 'review':
      return finish('How was your move?',
        'Would you be willing to share a short review of your experience with our team? You can reply here with what went well and what we could improve.');
  }
  const tomorrow = toISODate(addDays(parseISO(today), 1));
  const target = date || (template === 'tomorrow' ? tomorrow : undefined);
  const windows = publishedMoveWindows(project, shiftTimes)
    .filter(w => w.date >= today && (!target || w.date === target));
  if (!windows.length) {
    return finish('Checking your move details',
      'Could you confirm your preferred date, arrival time and destination for the move?',
      'No matching upcoming move shift is published. Check the schedule before confirming a date.');
  }
  const reminder = template === 'tomorrow';
  const when = reminder && windows[0].date === tomorrow ? ' for tomorrow' : '';
  const subject = reminder ? 'Move reminder' + when : 'Confirming your move';
  const intro = reminder ? 'A quick reminder of our plan' + when + '.' : 'Here is the schedule for your move.';
  const itinerary = windows.map(w => [dayLabel(w.date), ...w.times].join(' · ')).join('\n');
  const place = oneLine(project?.inputs.community) || oneLine(project?.inputs.destinationAddress);
  const ending = reminder
    ? 'Please let us know if anything has changed.'
    : 'Please reply to confirm or let us know if anything needs to change.';
  const warning = [
    windows.some(w => !w.times.length) && 'Check the missing shift time.',
    !place && 'Add the destination if needed.',
  ].filter(Boolean).join(' ');
  const message = [intro, itinerary, place && 'Destination · ' + place, ending].filter(Boolean).join('\n\n');
  return finish(subject, message, warning);
}

export function outreachRecipients(project: Project, contacts: CrmContact[], blocked: Set<string>) {
  const seen = new Set<string>();
  return (project.inputs.contacts ?? []).flatMap(row => {
    const id = row.crmId ? 'crm-' + row.crmId : 'project-' + row.id;
    if (seen.has(id) || (row.crmId && blocked.has(row.crmId))) return [];
    const { details, missing } = resolveContact(row, contacts);
    if (missing) return [];
    seen.add(id);
    const label = [contactSummary(details), details.contactType].filter(Boolean).join(' · ');
    return [{ id, details, label }];
  });
}

const phoneKey = (s: string) => s.replace(/(?:ext\.?|x)\s*\d+$/i, '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

export function blockedDestination(channel: OutreachChannel, address: string, blocked: ContactDetails[]) {
  const key = channel === 'email' ? address.trim().toLowerCase() : phoneKey(address);
  return !!key && blocked.some(c => channel === 'email'
    ? c.email?.trim().toLowerCase() === key
    : [c.cellPhone, c.workPhone].some(p => phoneKey(p || '') === key));
}

/** Build a single-recipient composer URI. Never accept separators, email
 * headers or phone extensions as part of a destination. */
export function composerLink(channel: OutreachChannel, address: string, subject: string, body: string, ios = false) {
  const to = address.trim();
  if (!body.trim()) return null;
  if (channel === 'email') {
    if (!/^[^\s<>,;:?&#%"@]+@[^\s<>,;:?&#%"@]+\.[^\s<>,;:?&#%"@]+$/.test(to)) return null;
    const mailbox = encodeURIComponent(to).replace('%40', '@');
    return 'mailto:' + mailbox + '?subject=' + encodeURIComponent(oneLine(subject))
      + '&body=' + encodeURIComponent(body.replace(/\r?\n/g, '\r\n'));
  }
  const phone = to.replace(/[\s().-]/g, '');
  if (!/^\+?\d{7,15}$/.test(phone)) return null;
  return 'sms:' + phone + (ios ? '&' : '?') + 'body=' + encodeURIComponent(body);
}
