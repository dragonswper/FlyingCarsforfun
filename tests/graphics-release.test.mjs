import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as T from '../dist/vendor/three.module.js';
import {HDRLoader} from '../dist/vendor/HDRLoader.js';
import {
  StadiumReflectionProbe,
  loadStadiumHDR,
} from '../dist/graphics/environment-probe.js';
import {
  stadiumLighting,
  focusStadiumShadow,
  contactShadowFade,
} from '../dist/graphics/stadium-look.js';
import {makeRocketBall} from '../dist/ball-model.js';

test('the original Blender probe is small, self-contained and genuinely HDR rather than a clipped display image', () => {
  const bytes = readFileSync(
      new URL(
        '../dist/assets/lighting/stadium-reflections.hdr',
        import.meta.url
      )
    ),
    report = JSON.parse(
      readFileSync(
        new URL(
          '../dist/assets/lighting/stadium-reflections.json',
          import.meta.url
        )
      )
    );
  assert.equal(report.originalArtwork, true);
  assert.equal(report.license, 'MIT');
  assert.equal(bytes.length, report.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), report.sha256);
  assert.ok(bytes.length < 150000);
  assert.ok(
    statSync(new URL('../' + report.sourceBlend, import.meta.url)).size > 50000
  );
  const parsed = new HDRLoader()
    .setDataType(T.FloatType)
    .parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
    );
  assert.equal(parsed.width, 512);
  assert.equal(parsed.height, 256);
  assert.ok(parsed.data.every(Number.isFinite));
  let peak = 0;
  for (let i = 0; i < parsed.data.length; i += 4)
    peak = Math.max(
      peak,
      parsed.data[i],
      parsed.data[i + 1],
      parsed.data[i + 2]
    );
  assert.ok(peak > 5 && peak < 30);
});
test('a delayed reflection load is shared and closing its view releases the source without touching a disposed renderer', async () => {
  let finish,
    loads = 0,
    disposed = 0;
  const source = new T.DataTexture();
  source.addEventListener('dispose', () => disposed++);
  const p = new StadiumReflectionProbe(null, {
    load: () => {
      loads++;
      return new Promise((resolve) => (finish = resolve));
    },
  });
  assert.equal(loads, 0);
  const a = p.prepare(),
    b = p.prepare();
  assert.equal(a, b);
  p.dispose();
  finish(source);
  assert.equal(await a, false);
  assert.equal(loads, 1);
  assert.equal(disposed, 1);
  assert.equal(p.target, null);
  assert.equal(await p.prepare(), false);
});
test('a failed optional reflection asset returns a stable fallback state instead of rejecting game preparation', async () => {
  let loads = 0;
  const p = new StadiumReflectionProbe(null, {
    load: async () => {
      loads++;
      throw Error('offline');
    },
  });
  assert.equal(await p.prepare(), false);
  assert.equal(p.failed, true);
  assert.equal(await p.prepare(), false);
  assert.equal(loads, 1);
  p.dispose();
});
test('focused sun shadows contain the actual player and retain direction as the car crosses the field', () => {
  const light = new T.DirectionalLight(),
    style = stadiumLighting('coast', true),
    focus = new T.Vector3(35, 3, -42),
    before = focus.clone();
  focusStadiumShadow(light, focus, style.offset, 2048);
  light.updateMatrixWorld();
  light.shadow.updateMatrices(light);
  const projected = new T.Vector3(focus.x, 0.17, focus.z).project(
    light.shadow.camera
  );
  assert.ok(
    Math.abs(projected.x) < 0.01 &&
      Math.abs(projected.y) < 0.01 &&
      Math.abs(projected.z) < 1
  );
  assert.ok(focus.equals(before));
  const direction = light.position.clone().sub(light.target.position);
  focusStadiumShadow(light, new T.Vector3(-25, 15, 40), style.offset, 2048);
  assert.ok(
    light.position.clone().sub(light.target.position).equals(direction)
  );
  assert.equal(contactShadowFade(0.17), 1);
  assert.equal(contactShadowFade(8), 0);
  assert.ok(contactShadowFade(3) < contactShadowFade(1));
});
test('ball readability preserves supplied texture and LEDs without mutating the model template', () => {
  const source = new T.Group(),
    map = new T.Texture(),
    panel = new T.MeshStandardMaterial({map}),
    led = new T.MeshStandardMaterial({emissive: '#21c98d'}),
    geometry = new T.SphereGeometry();
  source.add(new T.Mesh(geometry, panel), new T.Mesh(geometry, led));
  const root = makeRocketBall(source),
    a = root.children[0].material,
    b = root.children[1].material;
  assert.notEqual(a, panel);
  assert.equal(a.map, map);
  assert.equal(a.emissiveMap, map);
  assert.ok(a.emissiveIntensity > 0 && a.emissiveIntensity < 0.2);
  assert.equal(panel.emissive.getHex(), 0);
  assert.ok(b.emissive.equals(led.emissive));
  assert.ok(root.children[0].castShadow);
  geometry.dispose();
  map.dispose();
  panel.dispose();
  led.dispose();
  a.dispose();
  b.dispose();
});

test('the optional HDR request has an independent abort deadline and keeps decoded values linear', async () => {
  const bytes = readFileSync(
    new URL('../dist/assets/lighting/stadium-reflections.hdr', import.meta.url)
  );
  let options;
  const texture = await loadStadiumHDR('https://arena.test/probe.hdr', {
    fetcher: async (url, request) => {
      options = request;
      return {
        ok: true,
        arrayBuffer: async () =>
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      };
    },
  });
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.credentials, 'omit');
  assert.equal(texture.colorSpace, T.LinearSRGBColorSpace);
  assert.equal(texture.type, T.HalfFloatType);
  assert.equal(texture.flipY, true);
  assert.equal(texture.image.width, 512);
  texture.dispose();
  await assert.rejects(
    loadStadiumHDR('https://arena.test/unavailable.hdr', {
      fetcher: async () => ({ok: false}),
    }),
    /unavailable/
  );
});
