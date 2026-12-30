import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Exercise the real schedule and calendar with an isolated session. Stub only
// the app providers and download menu, which otherwise need a browser.
const bundle = await build({
  entryPoints: ['src/pages/SchedulePage.tsx'],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  plugins: [{
    name: 'test-session',
    setup(builder) {
      builder.onResolve({ filter: /\/(AppContext|AddShiftContext|ExportPlanButton)$/ },
        args => ({ path: args.path, namespace: 'session' }));
      builder.onLoad({ filter: /.*/, namespace: 'session' }, () => ({ contents: `
        export function useApp() { return globalThis.app }
        export function useAddShift() { return { sheetOpen: false } }
        export function ExportScheduleButton() { return 'Export schedule' }
      ` }));
    },
  }],
});

function schedule(phaseName) {
  return {
    days: [{
      date: '2027-02-05', label: 'Fri, Feb 5',
      entries: [{
        id: 'entry', date: '2027-02-05', phaseId: 'visit', phaseName, shift: 'AM',
        hours: 2, role: 'PM', assignedMember: null, warnings: [],
      }],
    }],
    totalScheduledHours: 2,
  };
}

function render({ wide, level = 'admin', draft = true, stored = true, published = true,
  locked = false, status = 'active' }) {
  const activeProject = {
    id: 'test',
    inputs: {
      clientName: 'Test', dateOverrides: [], targetMoveDate: '2027-02-05', phaseBudgets: {},
      status, scheduleLocked: locked,
    },
    schedule: published ? schedule('Live visit') : null,
  };
  const edited = { ...activeProject, schedule: schedule('Private visit') };
  const state = {
    projects: [activeProject], access: { level }, teamMembers: [],
    scheduleDrafts: draft ? { test: { base: activeProject, edited } } : {},
    shiftTimes: { am: '09:00', pm: '13:00' },
  };
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, require: createRequire(import.meta.url),
    app: { state, activeProject, scheduleDraftsStored: stored },
    window: { matchMedia: () => ({ matches: wide }) },
  });
  return renderToStaticMarkup(createElement(module.exports.SchedulePage));
}

for (const wide of [false, true]) {
  const layout = wide ? 'desktop' : 'phone';
  test(layout + ' editors can preview and publish, including the first schedule', () => {
    for (const level of ['admin', 'pm']) {
      const draft = render({ wide, level });
      assert.match(draft, /Private visit/);
      assert.match(draft, /Publish schedule/);
      assert.match(draft, /Discard draft/);
      assert.match(draft, /Private on this device/);
      assert.doesNotMatch(draft, /Export schedule|Live visit/);
    }
    assert.match(render({ wide, published: false }), /Private visit/);
    assert.match(render({ wide, published: false, draft: false }), /Generate draft/);
    assert.match(render({ wide, stored: false }), /Keep this tab open/);
  });

  test(layout + ' team members see only published shifts even with a local draft', () => {
    const team = render({ wide, level: 'team' });
    assert.match(team, /Live visit/);
    assert.doesNotMatch(team, /Private visit|Publish schedule|Discard draft|Add Shift|Regenerate|cursor:grab/);
    const empty = render({ wide, level: 'team', published: false });
    assert.match(empty, /No schedule has been published/);
    assert.doesNotMatch(empty, /Private visit|Generate draft/);
  });

  test(layout + ' respects project status and locks', () => {
    const inactive = render({ wide, status: 'draft' });
    assert.match(inactive, /Open Inputs/);
    assert.doesNotMatch(inactive, /Publish schedule/);
    const locked = render({ wide, locked: true });
    assert.match(locked, /Unlock the schedule/);
    assert.doesNotMatch(locked, /cursor:grab/);
    const archived = render({ wide, draft: false, status: 'archived' });
    assert.doesNotMatch(archived, /Publish schedule|Generate draft|Add Shift|Regenerate|cursor:grab/);
  });
}
