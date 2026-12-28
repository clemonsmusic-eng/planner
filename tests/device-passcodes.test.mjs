import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';

const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/access';
    export * from './src/lib/pageAccess';
    export * from './src/lib/devicePasscodes';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', write: false,
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('team and settings pages are admin-only and empty passcodes never unlock', async () => {
  for (const level of ['team', 'pm', 'admin']) {
    for (const page of ['team', 'settings']) {
      assert.equal(api.canOpenPage(level, page), level === 'admin');
      assert.equal(api.canOpenTab(level, page), api.canOpenPage(level, page));
    }
  }
  for (const role of api.GUARDED_LEVELS) {
    assert.equal(api.DEFAULT_PASSCODES[role], '');
    assert.equal(await api.verifyPasscode(api.DEFAULT_PASSCODES[role], ''), false);
    assert.equal(await api.verifyPasscode(api.DEFAULT_PASSCODES[role], randomUUID()), false);
  }
});

test('legacy custom codes still unlock, and only with the matching code', async () => {
  const custom = randomUUID();
  assert.equal(api.legacyPasscode(custom), true);
  assert.equal(await api.verifyPasscode(custom, custom), true);
  assert.equal(await api.verifyPasscode(custom, randomUUID()), false);
});

test('new passcodes require confirmation, use salted verifiers and survive reload', async () => {
  const code = randomUUID();
  assert.throws(() => api.makePasscode(' ', ' '), /6 characters/);
  assert.throws(() => api.makePasscode(code, randomUUID()), /do not match/);
  const saved = await api.makePasscode(code, code);
  assert.equal(api.legacyPasscode(saved), false);
  assert.notEqual(saved, await api.makePasscode(code, code));
  assert(!saved.includes(code));
  assert.equal(await api.verifyPasscode(JSON.parse(JSON.stringify(saved)), code), true);
  assert.equal(await api.verifyPasscode(saved, randomUUID()), false);
  assert.equal(await api.verifyPasscode(saved, saved), false);
});
