import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/lib/outreach.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
});
const { outreachDraft, outreachRecipients, publishedMoveWindows, blockedDestination, composerLink } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=outreach.mjs').toString('base64'));

const shiftTimes = { am: '09:00', pm: '13:00' };
const day = '2027-01-02';
const pm = { phaseId: 'phase-5-2', shift: 'PM', hours: 4, assignedMemberName: 'Crew member' };
const am = { phaseId: 'phase-5-1', shift: 'Full Day', hours: 9 };
const project = {
  inputs: {
    clientName: 'Chris Example', community: 'North Lake', destinationAddress: 'Private address', roomNumber: '999A',
    targetMoveDate: '2027-01-05', specialNotes: 'Client note', shiftNotes: [{ date: day, phaseId: am.phaseId, note: 'Gate code' }],
    shiftStartTimes: [{ date: day, phaseId: am.phaseId, time: '08:00' }],
  },
  schedule: {
    suggestedDates: { moveDay: '2027-01-05' },
    days: [
      { date: '2027-01-04', entries: [pm] },
      { date: day, entries: [pm, pm, am, am, { ...am, phaseId: 'phase-6' }] },
      { date: '2026-12-30', entries: [pm] },
      { date: '2027-02-31', entries: [am] },
    ],
  },
};
const options = { template: 'confirmation', project, shiftTimes, today: '2027-01-01' };

test('confirmation uses published days, not targets, collapses crew repeats, and omits private details', () => {
  const { body } = outreachDraft(options);
  assert.match(body, /Chris Example/);
  assert.match(body, /North Lake/);
  assert.match(body, /January 2, 2027 · 8:00 AM–5:00 PM · 1:00 PM–5:00 PM/);
  assert.match(body, /January 4, 2027/);
  assert.doesNotMatch(body, /Crew member|Gate code|Client note|Private address|999A|January 5|February|December/);
  assert.equal((body.match(/8:00 AM/g) ?? []).length, 1);
  assert.equal((body.match(/1:00 PM/g) ?? []).length, 2);
  assert.equal(publishedMoveWindows(project, shiftTimes).length, 3);
});

test('reminders refer to the selected visit and only call tomorrow tomorrow when accurate', () => {
  const reminder = outreachDraft({ ...options, template: 'tomorrow' });
  assert.match(reminder.body, /tomorrow/);
  assert.doesNotMatch(reminder.body, /January 4/);
  const future = outreachDraft({ ...options, date: '2027-01-04', template: 'tomorrow' });
  assert.match(future.body, /January 4/);
  assert.doesNotMatch(future.subject + future.body, /January 2|tomorrow/);
  for (const p of [{ ...project, schedule: null }, { ...project, inputs: { ...project.inputs, status: 'draft' } }]) {
    const empty = outreachDraft({ ...options, project: p });
    assert.match(empty.warning, /No matching/);
    assert.doesNotMatch(empty.body, /January|December/);
  }
  assert.match(outreachDraft({ ...options, date: '2027-01-05' }).warning, /No matching/);
});

test('thank-you, review and follow-up drafts can be used without sharing move details', () => {
  for (const template of ['thank-you', 'follow-up', 'review', 'crm']) {
    const message = outreachDraft({ ...options, template, recipientName: 'Robin Example' });
    assert.match(message.body, /^Hello Robin Example,/);
    assert.doesNotMatch(message.body, /North Lake|Private address|Crew member|Chris Example|Client note|January/);
    assert.ok(message.subject);
  }
});

test('recipients exclude stale links and opt-outs, and opted-out addresses are recognized even when retyped', () => {
  const optOut = { id: 'hidden', name: 'Robin', email: 'ROBIN@example.org', cellPhone: '+1 555-222-3333', workPhone: '555-123-4567 ext 3' };
  const keep = { id: 'keep', name: 'Pat', company: 'Test', email: 'pat@example.org', contactType: 'Client' };
  const single = { name: 'Project only', company: '', contactType: 'Family' };
  const contacts = ['hidden', 'deleted', 'keep', 'keep'].map(crmId => ({ crmId }));
  contacts.push({ id: 'local', crmId: null, details: single });
  const rows = outreachRecipients({ inputs: { contacts } }, [optOut, keep], new Set(['hidden']));
  assert.deepEqual(rows.map(c => c.details.name), ['Pat', 'Project only']);
  assert.ok(blockedDestination('email', ' robin@example.org ', [optOut]));
  assert.ok(blockedDestination('sms', '(555) 222-3333', [optOut]));
  assert.ok(blockedDestination('sms', '+15551234567', [optOut]));
  assert.equal(blockedDestination('email', 'pat@example.org', [optOut]), false);
  assert.equal(blockedDestination('sms', '', [optOut]), false);
});

test('native composer links preserve the edited message and keep the recipient separate from headers', () => {
  const body = 'Heading to A & B?\nSend a reply with #1.';
  const email = new URL(composerLink('email', 'person+test@example.org', 'Hello\r\nBcc: other@example.org', body));
  assert.equal(email.protocol, 'mailto:');
  assert.equal(decodeURIComponent(email.pathname), 'person+test@example.org');
  assert.equal(email.searchParams.get('subject'), 'Hello Bcc: other@example.org');
  assert.equal(email.searchParams.has('Bcc'), false);
  assert.equal(email.searchParams.get('body'), body.replace('\n','\r\n'));
  assert.equal(composerLink('sms', '+1 (555) 222-3333', '', body, true), 'sms:+15552223333&body=' + encodeURIComponent(body));
  assert.equal(composerLink('sms', '555-222-3333', '', body), 'sms:5552223333?body=' + encodeURIComponent(body));
  for (const bad of ['a@b.com?cc=c@d.com','a@b.com,c@d.com','a@b.com\nBcc: c@d.com','a%0A@b.com','']) {
    assert.equal(composerLink('email', bad, '', body), null);
  }
  assert.equal(composerLink('sms', '5552223333;5554448888', '', body), null);
  assert.equal(composerLink('email', 'a@b.com', '', ' '), null);
});
