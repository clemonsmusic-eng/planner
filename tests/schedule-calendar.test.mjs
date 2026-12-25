import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Use the app's React instance to render both layouts without a browser.
const bundle = await build({
  entryPoints: ['src/components/ScheduleCalendar.tsx'],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
});
const module = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module, require: createRequire(import.meta.url) });
const { ScheduleCalendar } = module.exports;

const visit = { phaseId: 'visit', phaseName: 'First Visit: Planning', shift: 'AM' };
const pack = { phaseId: 'pack', phaseName: 'Packing', shift: 'PM' };
const days = [
  { date: '2026-05-05', entries: [visit, visit] },
  { date: '2026-05-16', entries: [visit, pack, pack] },
  { date: '2026-06-12', entries: [pack] },
];

function render(props = {}) {
  return renderToStaticMarkup(createElement(ScheduleCalendar, {
    days, compact: true, activeDate: null, onPickDate() {}, dropDate: null,
    dragging: false, disabled: false, ...props,
  }));
}

test('phone calendar counts distinct shifts and links weekend days to the list', () => {
  const html = render({ disabled: true, activeDate: '2026-05-16' });
  assert.match(html, /May 2026/);
  assert.match(html, /aria-controls="sched-day-2026-05-16" aria-pressed="true"/);
  assert.match(html, /Saturday, May 16, 2026/);
  assert.equal(html.match(/2 shifts/g)?.length, 1);
  assert.match(html, />AM</);
  assert.doesNotMatch(html, /2026-06-12|disabled=|Drag a shift/);
});

test('a project without shifts opens at its target month', () => {
  const html = render({ days: [], fallbackDate: '2027-04-01' });
  assert.match(html, /April 2027/);
  assert.doesNotMatch(html, /data-cal-date/);
});

test('wide calendar retains phase names and drop targets on unscheduled days', () => {
  const html = render({ compact: false });
  assert.match(html, /First Visit: Planning/);
  assert.match(html, /data-cal-date="2026-05-06"/);
  assert.match(html, /Drag a shift/);
});
