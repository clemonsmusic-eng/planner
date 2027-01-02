import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const bundle = await build({
  stdin: { contents: `
    export { MainMenuLinks } from './src/components/MainMenuLinks';
    export { ToolShortcut } from './src/components/ToolShortcut';
    export * from './src/components/navDestinations';
  `, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  plugins: [{
    name: 'menu-session',
    setup(builder) {
      builder.onResolve({ filter: /\/store\/AppContext$/ }, args => ({ path: args.path, namespace: 'session' }));
      builder.onLoad({ filter: /.*/, namespace: 'session' }, () => ({
        contents: 'export function useApp() { return globalThis.app }',
      }));
    },
  }],
});

function render(level, activeTab) {
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, require: createRequire(import.meta.url),
    app: { state: { access: { level }, activeTab, projectListFilter: 'active' } },
  });
  const { MainMenuLinks, ToolShortcut, NAV_DESTINATIONS, AUTOMATIONS, WEEKLY_STAFFING } = module.exports;
  const shortcut = destination => renderToStaticMarkup(createElement(ToolShortcut, { destination }));
  return {
    nav: renderToStaticMarkup(createElement(MainMenuLinks)),
    top: NAV_DESTINATIONS.map(item => item.tab),
    staffing: shortcut(WEEKLY_STAFFING), automations: shortcut(AUTOMATIONS),
  };
}

test('Calendar retains its direct link and expands for Move Day at every access level', () => {
  for (const level of ['admin', 'pm', 'team']) {
    const { nav, top } = render(level, 'calendar');
    assert.ok(top.includes('calendar'));
    assert.ok(!top.some(tab => ['move-day', 'staffing', 'automations'].includes(tab)));
    assert.match(nav, /aria-current="page"[^>]*>.*?Calendar</);
    assert.match(nav, /aria-label="Calendar options" aria-expanded="false"/);
    const move = render(level, 'move-day').nav;
    assert.match(move, /aria-label="Calendar options" aria-expanded="true"/);
    assert.match(move, /aria-current="page"[^>]*>.*?Move Day</);
    assert.doesNotMatch(move, /Weekly staffing|Automations/);
  }
});

test('admin shortcuts appear on their respective pages and mark the active menu section', () => {
  const team = render('admin', 'team'), settings = render('admin', 'settings');
  assert.match(team.staffing, /Weekly staffing/);
  assert.equal(team.automations, '');
  assert.match(settings.automations, /Automations/);
  assert.equal(settings.staffing, '');
  assert.equal(render('admin', 'home').staffing, '');
  assert.match(render('admin', 'staffing').nav, /aria-current="location"[^>]*>.*?>Team</);
  assert.match(render('admin', 'automations').nav, /aria-current="location"[^>]*>.*?>Settings</);
});

test('project managers retain a staffing shortcut on Home without exposing admin controls', () => {
  assert.match(render('pm', 'home').staffing, /Weekly staffing/);
  for (const level of ['pm','team']) {
    assert.doesNotMatch(render(level, 'home').nav, />(Team|Settings)</);
  }
  const team = render('team', 'home');
  assert.equal(team.staffing, '');
  assert.equal(team.automations, '');
});
