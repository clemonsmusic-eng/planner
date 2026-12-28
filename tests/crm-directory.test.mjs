import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['./src/lib/crmDirectory.ts'],
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { directoryRows, linkedCounts, cleanView, columns, prepareContactSave } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function contact(id, fields = {}) {
  return {
    id, company: '', name: '', email: '', contactType: '', address: '', workPhone: '', cellPhone: '',
    serviceDescription: '', notes: '', createdAt: '2026-08-12', updatedAt: '2026-08-12', ...fields,
  };
}
const office = contact('a', { company: 'Oak 10', contactType: 'Community', address: '7 Taylor Road, Fieldstone',
  workPhone: '(555) 110-2121', email: 'desk@example.org' });
const person = contact('b', { company: 'Oak 10', contactType: 'Coordinator', name: 'Mel West', cellPhone: '+1 555.810.6192' });
const vendor = contact('c', { company: 'Oak 2', contactType: 'Mover', name: 'Pat Lee', notes: 'Blue van', email: 'pat@example.org' });
const book = [office, person, vendor];
const counts = linkedCounts([{ inputs: { contacts: [{ crmId: 'a' }, { crmId: 'a' }, { crmId: null }, { crmId: 'b' }] } },
  { inputs: { contacts: [{ crmId: 'b' }] } }, { inputs: {} }]);
const ids = (opts) => directoryRows(book, counts, { ...cleanView, ...opts }).map((row) => row.id);

test('address, phone, email, notes and company searches include the right rows', () => {
  for (const query of ['Fieldstone', 'Taylor 7', '555-110-2121', '1 (555) 110-2121', 'desk@EXAMPLE.org']) {
    assert.deepEqual(ids({ query }), ['a']);
  }
  assert.deepEqual(ids({ query: '5558106192' }), ['b']);
  assert.deepEqual(ids({ query: 'van blue' }), ['c']);
  assert.deepEqual(ids({ query: 'Oak 10' }), ['a', 'b']);
  assert.deepEqual(ids({ query: '---' }), []);
});

test('views combine with exact types and query, and count a project once per contact', () => {
  assert.equal(counts.get('a'), 1);
  assert.equal(counts.get('b'), 2);
  assert.deepEqual(ids({ view: 'linked', sort: 'projects', descending: true }), ['b', 'a']);
  assert.deepEqual(ids({ view: 'community' }), ['a']);
  assert.deepEqual(ids({ view: 'people', type: 'Mover', query: 'blue' }), ['c']);
  assert.deepEqual(ids({ view: 'missing' }), ['c', 'b']);
  assert.deepEqual(ids({ view: 'missing', type: 'Community' }), []);
  assert.deepEqual(book.map((c) => c.id), ['a', 'b', 'c']);
});

test('every column sorts in either direction with numeric text and empty fields last', () => {
  for (const { key: sort } of columns) {
    const rows = [contact('1', { [sort]: '10' }), contact('2', { [sort]: '2' })];
    if (sort !== 'projects') rows.push(contact('3'));
    const links = new Map([['1', 10], ['2', 2]]);
    for (const descending of [false, true]) {
      const list = directoryRows(rows, links, { ...cleanView, sort, descending });
      assert.deepEqual(list.slice(0, 2).map((r) => r.id), descending ? ['1', '2'] : ['2', '1'], sort);
      if (rows.length === 3) assert.equal(list[2].id, '3', sort);
    }
  }
});

test('new contacts require a company or a name and untouched saves are no-ops', () => {
  assert.ok(prepareContactSave(contact('d', { name: '  ', email: 'a@example.org' }), null, book).error);
  const next = prepareContactSave(contact('d', { name: ' Kit ' }), null, book).contacts;
  assert.equal(next.length, 4);
  assert.equal(next[3].name, 'Kit');
  assert.equal(prepareContactSave(person, person, book).contacts, book);
  assert.equal(book.length, 3);
});

test('saving a draft preserves incoming edits, refusing collisions and deleted rows', () => {
  const draft = { ...person, company: 'Willow' };
  const latest = [vendor, { ...person, notes: 'Side door' }];
  const saved = prepareContactSave(draft, person, latest).contacts;
  assert.equal(saved[1].notes, 'Side door');
  assert.equal(saved[1].company, 'Willow');
  assert.equal(saved[0], vendor);
  assert.equal(latest[1].company, 'Oak 10');
  assert.equal(prepareContactSave(draft, person, [{ ...person, company: 'Maple' }]).field, 'company');
  assert.ok(prepareContactSave(draft, person, [office]).error);
  assert.ok(prepareContactSave({ ...person, name: '' }, person, [{ ...person, company: '' }]).error);
});
