import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const bundle = await build({
  stdin: { contents: `
    export * from './src/components/FileList';
    export * from './src/lib/floorPlanFiles';
    export * from './src/lib/fileStore';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic',
  external: ['react', 'react-dom'],
  plugins: [{ name: 'mock-storage', setup(b) {
    b.onResolve({filter: /\/supabase$/}, () => ({path:'client',namespace:'mock'}));
    b.onLoad({filter: /.*/,namespace:'mock'}, () => ({
      contents: 'export const supabase = client, isRemoteEnabled = true',
    }));
  } }],
});

function setup(upload) {
  const store = new Map();
  const files = new Map();
  const module = {};
  const indexedDB = {
    open() {
      const req = { result: { transaction() {
        const tx = { objectStore: () => ({
          get: id => ({result: files.get(id)}),
          put: (blob, id) => { files.set(id, blob); return {result:id}; },
        }) };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      } } };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  };
  runInNewContext(bundle.outputFiles[0].text, {
    module, require: createRequire(import.meta.url), Blob, DOMException, indexedDB,
    localStorage: { getItem:k => store.get(k), setItem:(k,v) => store.set(k,v) },
    client: { storage: { from: () => ({upload}) } },
  });
  return module.exports;
}

test('floor plan chooser leaves iOS Files unrestricted while Photos remains image-only', () => {
  const { FileList } = setup();
  const input = kind => renderToStaticMarkup(createElement(FileList, {kind, files:[], projectId:'p'}))
    .match(/<input[^>]+type="file"[^>]*>/)[0];
  assert.doesNotMatch(input('floorPlan'), /accept=|capture=/);
  assert.match(input('floorPlan'), /multiple/);
  assert.match(input('photo'), /accept="image\/\*"/);
});

test('recognize native plans by name even with missing or ZIP types, and reject unrelated documents', () => {
  const { floorPlanUploadType: type, isNativePlan } = setup();
  for (const name of ['new plan.sh3d','Floor.SH3D','model.Sh3X']) {
    for (const mime of ['', 'application/zip', 'application/octet-stream', 'application/x-sweethome3d']) {
      const file = { name, type:mime };
      assert.ok(isNativePlan(file));
      assert.equal(type(file), 'application/octet-stream');
    }
  }
  for (const name of ['floor.sh3d.exe','floor.zip','unrelated.docx','floor.sh3d.html','sh3x']) {
    assert.equal(type({name, type:''}), undefined);
  }
  assert.equal(type({name:'Plan.PDF',type:''}),'application/pdf');
  assert.equal(type({name:'Photo.heic',type:''}),'image/heic');
  assert.equal(type({name:'scan',type:'image/jpeg'}),'image/jpeg');
});

test('background sync waits for the current file upload, and a failed upload can retry', async () => {
  let calls = 0, finish;
  const api = setup(async () => {
    calls++;
    if (calls === 1) return new Promise(resolve => { finish = resolve; });
    return {error:null};
  });
  const projects = [{id:'p',documents:{floorPlans:[{id:'a'}]}}];
  await api.putFile('a', new Blob(['abc']), 'p');
  const sweep = api.sweepFiles(projects);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,1);
  finish({error:new Error('offline')});
  assert.equal((await sweep).outstanding, 1);
  assert.equal((await api.sweepFiles(projects)).uploaded, 1);
  assert.equal(calls,2);
  assert.ok(api.isUploaded('a'));
  assert.equal((await api.sweepFiles(projects)).outstanding, 0);
  assert.equal(calls,2);
});
