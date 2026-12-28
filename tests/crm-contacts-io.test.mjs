import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/lib/contactsIo.ts'],
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { contactsToCsv, contactsToVcf, markDuplicates, parseContactFile } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=contacts-io.mjs').toString('base64'));

const csv = (...rows) => parseContactFile('contacts.csv',
  ['Company,Contact Name,Email,Work Phone,Cell Phone', ...rows].join('\n')).contacts;

test('repeated email addresses match saved contacts and earlier file rows without dropping any', () => {
  const saved = csv('Harbor,Alex,alex@example.com');
  const rows = csv('Hill,Sam,Sam@example.com', 'River,Avery, sam@EXAMPLE.COM ', 'Harbor,AJ,ALEX@example.com');
  const result = markDuplicates(rows, saved);
  assert.deepEqual(result.map(r => r.duplicateOf), [null, rows[0].id, saved[0].id]);
  assert.equal(result[1].match.source, 'file');
  assert.equal(result[2].match.source, 'CRM');
  assert.equal(result[2].match.label, 'Harbor · Alex');
  assert.equal(result[2].match.field, 'email');
  assert.ok(rows.every(r => r.duplicateOf === null));
});

test('shared phone numbers across work and mobile fields can be reviewed separately', () => {
  const saved = csv('Club,Marie,m@example.com,+1 (555) 222-3456 ext. 4');
  const rows = csv(
    'Club,Jack,j@example.com,,5552223456',
    'House,Oliver,o@example.com,555-333-4567,555-333-4567',
    'House,Lou,l@example.com,,(555) 333-4567 x213',
    'Club,Pat,p@example.com,,',
  );
  const result = markDuplicates(rows, saved);
  assert.deepEqual(result.map(r => r.duplicateOf), [saved[0].id, null, rows[1].id, null]);
  assert.equal(result[0].match.field, 'phone');
  assert.equal(result[2].match.source, 'file');
});

test('names and company still match without email and preserve separate staff at a company', () => {
  const saved = csv('Oak Creek,Jo', 'Oaks,');
  const rows = csv('Oak  Creek,JO', 'Oak Creek,Other', 'Oaks,', 'Oaks,New', ',,ignored@example.com');
  assert.deepEqual(markDuplicates(rows, saved).map(r => r.duplicateOf), [saved[0].id, null, saved[1].id, null]);
});

test('CSV and vCard exports round-trip only the chosen contacts and can also detect repeats', async () => {
  const contacts = csv('Oak Creek,Sam,test@example.com,555-222-1234', 'Other,Jo,jo@example.com');
  for (const [file, encode] of [['contacts.csv', contactsToCsv], ['contacts.vcf', contactsToVcf]]) {
    const exported = await encode([contacts[0], contacts[0]]).text();
    const rows = parseContactFile(file, exported).contacts;
    assert.deepEqual(rows.map(c => c.name), ['Sam', 'Sam']);
    assert.deepEqual(markDuplicates(rows, []).map(r => r.duplicateOf), [null, rows[0].id]);
    assert.equal(rows[0].company, 'Oak Creek');
    assert.equal(rows[0].workPhone, '555-222-1234');
  }
});
