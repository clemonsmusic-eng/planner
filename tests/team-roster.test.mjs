import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const bundle = await build({
  stdin: { contents: `
    export { TeamRoster } from './src/components/TeamRoster';
    export { MemberAvailability } from './src/components/MemberAvailability';
    export { MemberRoles } from './src/components/MemberRoles';
    export { SETTINGS_GROUPS, resolveOrder } from './src/lib/settingsLayout';
  `, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  plugins: [{
    name: 'team-session',
    setup(builder) {
      builder.onResolve({ filter: /\/store\/AppContext$/ }, args => ({ path: args.path, namespace: 'session' }));
      builder.onLoad({ filter: /.*/, namespace: 'session' }, () => ({
        contents: 'export function useApp() { return { state: { shiftTimes: { am: "09:00", pm: "12:30" } } } }',
      }));
    },
  }],
});

// Local noon on a Monday, independent of the machine's time zone.
class Monday extends Date {
  constructor(...args) { super(...(args.length ? args : [2027, 0, 4, 12])); }
}
const module = { exports: {} };
const load = createRequire(import.meta.url);
runInNewContext(bundle.outputFiles[0].text, {
  module, Date: Monday,
  // No layout or scrolling on the server.
  require: id => id === 'react' ? { ...load(id), useLayoutEffect: load(id).useEffect } : load(id),
});
const { TeamRoster, MemberAvailability, MemberRoles, SETTINGS_GROUPS, resolveOrder } = module.exports;

const today = { startDate: '2027-01-04', endDate: '2027-01-04' };
const regular = { Mon: 'PM', Tue: 'AM', Wed: 'Full Day', Thu: 'Full Day', Fri: 'Full Day', Sat: 'Unavailable', Sun: 'Unavailable' };
const member = {
  id: 'm', name: 'Taylor', isPriority: true, minHoursPerWeek: 12, maxHoursPerWeek: 30,
  phaseRoles: { 'phase-1': ['Lead', 'Specialist'], 'phase-2': 'N/A', 'phase-3': ['Specialist'] },
  experience: { packAndSort: 'High', cleanout: 'Low' },
  availability: { ...regular, overrides: [
    { id: 'later', startDate: '2027-02-01', endDate: '2027-02-01', slot: 'AM' },
    { id: 'once', ...today, slot: 'Custom', startTime: '10:15', endTime: '16:30', note: 'Training' },
  ] },
};
const onLeave = { ...member, id: 'b', name: 'Alex', isPriority: false,
  timeOff: [{ id: 'off', ...today, note: 'Personal appointment' }] };

function render(component, props) {
  const snapshot = structuredClone(props);
  const html = renderToStaticMarkup(createElement(component, {
    ...props, onChange: () => assert.fail('Rendering must not change the roster'),
  }));
  assert.deepEqual(props, snapshot);
  return html;
}

test('compact roster preserves staff order and resolves temporary hours, leave and regular availability', () => {
  const members = [member, onLeave, { ...member, name: 'Robin', id: 'r', availability: regular }];
  const html = render(TeamRoster, { members });
  const rows = Array.from(html.matchAll(/<li\b[^>]*>(.*?)<\/li>/gs), match => match[1]);
  assert.equal(rows.length, 3);
  assert.match(rows[0], /Taylor.*Priority.*Lead, Specialist.*12–30 hrs.*10:15am–4:30pm.*Temporary/);
  assert.doesNotMatch(rows[0], /Specialist, Specialist/);
  assert.match(rows[1], /Alex.*Time off/);
  assert.doesNotMatch(rows[1], /Temporary|10:15am|Priority/);
  assert.match(rows[2], /Robin.*Afternoon/);
  assert.doesNotMatch(html, /Training|Personal appointment|Remove from team|Availability Block|Team Experience/);
  assert.match(html, /Search team members/);
  assert.match(html, /Reorder/);
});

test('an empty roster offers adding a member without search or reorder controls', () => {
  const html = render(TeamRoster, { members: [] });
  assert.match(html, /Add member/);
  assert.doesNotMatch(html, /Search team members|Reorder/);
});

test('availability brings exceptions and leave together while keeping all seven regular slots', () => {
  const html = render(MemberAvailability, { member: onLeave });
  assert.match(html, /Temporary availability.*Training.*Time off takes priority.*On leave today.*Personal appointment/);
  assert.match(html, /Regular weekly availability.*12:30 PM/);
  assert.equal((html.match(/<select\b/g) ?? []).length, 7);
  assert.match(html, /Alex Monday availability[^>]*>.*?value="PM" selected=""/);
});

test('phase approvals and the two experience ratings are available under one member', () => {
  const html = render(MemberRoles, { member });
  assert.match(html, /Taylor, First Visit: Planning, Lead, Specialist/);
  assert.match(html, /Taylor, Second Visit[^"]*, No roles/);
  assert.match(html, /Taylor Pack &amp; Sort"[^>]*>.*?value="High" selected=""/);
  assert.match(html, /Taylor Cleanout"[^>]*>.*?value="Low" selected=""/);
});

test('older panel preferences cannot bring redundant Team panels back into Settings', () => {
  const retired = ['team', 'phaseRoles', 'teamExperience', 'list:role', 'list:availability-block'];
  const stored = { employees: retired, shiftVariables: [...retired, 'shiftTimes'] };
  assert.ok(!SETTINGS_GROUPS.some(group => group.key === 'employees'));
  const keys = SETTINGS_GROUPS.flatMap(group => resolveOrder(group, stored));
  assert.ok(keys.includes('shiftTimes'));
  assert.ok(!keys.some(key => retired.includes(key)));
});
