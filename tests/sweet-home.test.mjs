import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import { build } from 'esbuild';

// Use the browser reader, with the XML DOM supplied for Node.
globalThis.DOMParser = DOMParser;
const bundle = await build({
  stdin: { contents: `
    export * from './src/lib/sweetHome/archive';
    export * from './src/lib/sweetHome/geometry';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const source = bundle.outputFiles[0].text + '\n//# sourceURL=sweet-home.mjs';
const { readPlan, inches, layout } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

// Synthetic two-storey home saved with Sweet Home 3D's DefaultHomeOutputStream.
// The SH3D has only the binary Home stream, the SH3X only Home.xml. Both embed
// the same small calibration image. Neither requires a furniture catalogue.
for (const ext of ['sh3d', 'sh3x']) {
  test(`reads .${ext} rooms, dimensions, furniture and per-floor images`, async () => {
    const bytes = await readFile(new URL(`fixtures/two-floors.${ext}`, import.meta.url));
    const plan = await readPlan(new Blob([bytes]));
    assert.equal(plan.selected, 0);
    assert.deepEqual(plan.floors.map(f => f.name), ['Ground floor', 'Upstairs']);
    const [ground, upstairs] = plan.floors;
    assert.deepEqual(ground.drawings.filter(d => d.kind === 'room').map(r => r.name), ['Living room', 'Kitchen']);
    assert.equal(ground.drawings.filter(d => d.kind === 'wall').length, 8);
    assert.deepEqual(ground.pieces.map(p => p.name), ['Sofa', 'Chair', 'Table']);
    const [sofa, chair] = ground.pieces;
    assert.deepEqual([sofa.width, sofa.depth, sofa.height].map(inches), ['85″', '37″', '31.1″']);
    assert.ok(Math.abs(chair.angle - 0.48) < 0.001);
    const line = layout(ground).drawings.find(d => d.kind === 'dimensionLine');
    assert.equal(line.length, 860);
    assert.equal(line.offset, -52);
    assert.equal(ground.background, undefined);
    assert.deepEqual(upstairs.pieces.map(p => p.name), ['Desk']);
    assert.equal(upstairs.drawings.find(d => d.kind === 'label').text, 'Books');
    assert.deepEqual(upstairs.background, { image: '0', x: -45, y: -45, scale: 1.5 });
    assert.equal((await plan.background('0')).type, 'image/png');
    assert.equal(await plan.background('https://example.invalid/image.png'), null);
  });
}

test('keeps group members on the selected floor, skipping hidden furniture', async () => {
  const plan = await readPlan(new Blob([`<home selectedLevel="up">
    <level id="down"/><level id="up" name="Attic"/>
    <furnitureGroup level="up">
      <pieceOfFurniture name="Café table" width="100" depth="60" height="75"/>
      <furnitureGroup visible="false"><light name="Lamp"/></furnitureGroup>
      <pieceOfFurniture name="Chair" visible="false"/>
      <doorOrWindow name="Skylight"/>
    </furnitureGroup>
  </home>`]));
  assert.equal(plan.selected, 1);
  assert.equal(layout(plan.floors[0]), null);
  assert.deepEqual(plan.floors[1].pieces.map(p => [p.name, p.opening]), [['Café table', false], ['Skylight', true]]);
});

test('fits curved walls, rotated furniture and negative coordinates', async () => {
  const { floors } = await readPlan(new Blob([`<home>
    <wall xStart="-100" yStart="0" xEnd="100" yEnd="0" arcExtent="3.14159265"/>
    <pieceOfFurniture x="-50" y="120" width="150" depth="10" angle="1.570796"/>
  </home>`]));
  const fit = layout(floors[0]);
  assert.ok(fit.drawings[0].points.length > 2);
  assert.ok(fit.x < -100 && fit.y < -100 && fit.y + fit.height > 195);
});

test('rejects non-plans, corrupt data and unsupported XML', async () => {
  for (const data of ['<other/>', 'PK', new Uint8Array([0xac, 0xed, 0, 5]), '<!DOCTYPE home><home/>']) {
    await assert.rejects(readPlan(new Blob([data])), /Sweet Home 3D|XML/);
  }
});
