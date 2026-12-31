import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { outputFiles } = await build({
  entryPoints: ['src/components/MoveStops.tsx'],
  bundle: true, platform: 'node', format: 'cjs', write: false, packages: 'external',
});
const module = {};
runInNewContext(outputFiles[0].text, { module, require: createRequire(import.meta.url), crypto });
const { MoveRoute, StopForm } = module.exports;
const date = '2027-01-18';
const stops = [
  { id: 'after', position: 'after', kind: 'Disposal', name: 'Scrap yard', address: 'Third St' },
  { id: 'other', position: 'between', kind: 'Donation', name: 'Shelter', address: 'Other St', date: '2027-01-19' },
  { id: 'first', position: 'between', kind: 'Family', name: 'Family home', address: 'Elm St', date,
    contactName: 'Jane Example', phone: '555-0101 ext 21', notes: 'Use the side entrance', time: 'Before noon' },
  { id: 'second', position: 'between', kind: 'Storage unit', name: 'East Storage', address: '15 A & B Road', unit: '402' },
  { id: 'before', position: 'before', kind: 'Pickup', name: 'Packing store', address: 'Before St' },
];
const inputs = { moveType: 'Full Move', originAddress: 'Origin St', destinationAddress: 'Destination St',
  community: 'West Park', roomNumber: '102B', extraStops: stops };
const route = (values = inputs, manager = true) =>
  renderToStaticMarkup(createElement(MoveRoute, { project: { inputs: values }, date, manager }));

test('published route keeps the original locations, interleaves stops in order and filters by move day', () => {
  const before = structuredClone(inputs);
  const html = route();
  const locations = Array.from(html.matchAll(/daddr=([^"]+)/g), match => decodeURIComponent(match[1]));
  assert.deepEqual(locations, ['Before St', 'Origin St', 'Elm St', '15 A & B Road', 'Destination St', 'Third St']);
  assert.doesNotMatch(html, /Shelter/);
  assert.match(html, /15%20A%20%26%20B%20Road/);
  assert.match(html, /Room 102B/);
  assert.match(html, /Unit 402/);
  assert.match(html, /Use the side entrance/);
  assert.match(html, /555-0101 ext 21/);
  assert.match(html, /href="tel:5550101"/);
  assert.deepEqual(inputs, before);
});

test('crew can see the route and times without private contact details or instructions', () => {
  const html = route(inputs, false);
  assert.match(html, /Before noon/);
  assert.match(html, /East Storage/);
  assert.doesNotMatch(html, /Jane Example|555-0101|tel:|side entrance/);
});

test('inbound and older projects do not get phantom origins, stops or map links', () => {
  const inbound = route({ ...inputs, moveType: 'Inbound' });
  assert.doesNotMatch(inbound, /Origin St|Directions to origin/);
  assert.match(inbound, /Packing store/);
  assert.match(inbound, /Directions to destination/);
  const older = route({ ...inputs, extraStops: undefined, originAddress: '' });
  assert.match(older, /Address unavailable/);
  assert.doesNotMatch(older, /Directions to origin|Family home/);
  assert.equal(older.match(/maps.apple.com/g).length, 1);
});

test('stop editor offers published dates once per day and preserves an existing custom stop', () => {
  const move = { date, entries: [{ phaseId: 'phase-5-1' }, { phaseId: 'phase-5-2' }] };
  const project = { inputs, schedule: { days: [move, { date: '2027-01-17', entries: [{ phaseId: 'phase-1' }] }] } };
  const html = renderToStaticMarkup(createElement(StopForm, {
    project, initial: { ...stops[2], date: '2027-01-20', kind: 'Art gallery' },
  }));
  assert.equal(html.match(/2027-01-18/g).length, 1);
  assert.doesNotMatch(html, /2027-01-17/);
  assert.match(html, /2027-01-20/);
  assert.match(html, /No published move/);
  assert.match(html, /Art gallery/);
  assert.match(html, /Jane Example/);
});
