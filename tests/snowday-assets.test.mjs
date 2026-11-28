import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Box3} from '../dist/vendor/three.module.js';
import {GLTFLoader} from '../dist/vendor/GLTFLoader.js';
import {validateOriginalArena} from '../dist/original-arena-assets.js';
import {ARENAS} from '../dist/arenas.js';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
async function asset(path) {
  const bytes = read(path),
    doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12))),
    scene = (
      await new GLTFLoader().parseAsync(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
        ''
      )
    ).scene;
  return {bytes, doc, scene};
}

test('Glacier is an original calibrated Blender rink with eight material draws and bounded geometry', async () => {
  const {bytes, doc, scene} = await asset('dist/assets/maps/glacier.glb'),
    report = JSON.parse(read('dist/assets/maps/glacier.json'));
  assert.equal(validateOriginalArena(scene, 'glacier'), true);
  assert.equal(doc.meshes.length, 8);
  assert.equal(doc.images, undefined);
  assert.ok(report.sourceProps > 1000);
  assert.ok(report.triangles < 25000);
  assert.ok(bytes.length < 1.2e6);
  assert.equal(report.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(
    statSync(new URL('../art/glacier.blend', import.meta.url)).size > 50000
  );
  assert.equal(ARENAS.glacier.grass, undefined);
});

test('the original Blender puck matches its physical cylinder and has no remote textures', async () => {
  const {bytes, doc, scene} = await asset('dist/assets/snowday/puck.glb'),
    report = JSON.parse(read('dist/assets/snowday/puck.json')),
    puck = scene.getObjectByName('Glacier_Puck');
  assert.ok(puck);
  const box = new Box3().setFromObject(puck);
  assert.ok(Math.abs(box.max.x - 1.2) < 1e-5);
  assert.ok(Math.abs(box.min.x + 1.2) < 1e-5);
  assert.ok(Math.abs(box.max.y - 0.16) < 1e-5);
  assert.ok(Math.abs(box.min.y + 0.16) < 1e-5);
  assert.equal(doc.images, undefined);
  assert.ok(doc.buffers.every((b) => !b.uri));
  assert.ok(report.triangles < 1500 && bytes.length < 100000);
  assert.equal(report.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(
    statSync(new URL('../art/snowday-puck.blend', import.meta.url)).size > 5000
  );
});
