import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../dist/vendor/three.module.js';
import {renderingPreferences} from '../dist/render-settings.js';
import {
  cartoonPreferences,
  resolveCartoon,
  CARTOON_PRESETS,
} from '../dist/graphics/cartoon-presets.js';
import {CelMaterials} from '../dist/graphics/cel-materials.js';

test('old and invalid saved graphics preferences leave cartoon effects off', () => {
  for (const cartoon of [
    undefined,
    null,
    'typo',
    'constructor',
    '__proto__',
    {},
    1970,
  ]) {
    assert.equal(cartoonPreferences({cartoon}).cartoon, 'off');
  }
  assert.equal(resolveCartoon({}).active, false);
  assert.equal(renderingPreferences().cartoonStrength, 100);
  assert.equal(
    cartoonPreferences({cartoonStrength: Infinity}).cartoonStrength,
    100
  );
  assert.equal(cartoonPreferences({cartoonStrength: -100}).cartoonStrength, 0);
  assert.equal(cartoonPreferences({cartoonStrength: 900}).cartoonStrength, 100);
  assert.equal(
    resolveCartoon({cartoon: '1990s', cartoonStrength: 0}).active,
    false
  );
});
test('all four eras persist through existing graphics normalisation and auto reduces mobile work', () => {
  for (const cartoon of Object.keys(CARTOON_PRESETS)) {
    const settings = renderingPreferences(
      JSON.parse(
        JSON.stringify({cartoon, cartoonStrength: 65, cartoonQuality: 'auto'})
      )
    );
    assert.equal(settings.cartoon, cartoon);
    assert.equal(settings.cartoonStrength, 65);
    assert.equal(resolveCartoon(settings, {mobile: true}).detail, 'light');
    assert.equal(resolveCartoon(settings, {tier: 'low'}).detail, 'light');
    assert.equal(resolveCartoon(settings, {tier: 'high'}).detail, 'full');
    assert.equal(
      resolveCartoon({...settings, cartoonQuality: 'full'}, {mobile: true})
        .detail,
      'full'
    );
  }
});
test('cel materials preserve decals, textures and identity, then restore callbacks on Off and disposal', () => {
  const cel = new CelMaterials(),
    root = new T.Group(),
    texture = new T.Texture();
  const material = new T.MeshStandardMaterial({map: texture});
  let decalCalls = 0;
  const decal = function (shader) {
    assert.equal(this, material);
    decalCalls++;
    shader.uniforms.decal = {value: 1};
  };
  const key = () => 'custom-decal';
  material.onBeforeCompile = decal;
  material.customProgramCacheKey = key;
  const mesh = new T.Mesh(new T.SphereGeometry(), material);
  const unlit = new T.MeshBasicMaterial();
  root.add(mesh, new T.Mesh(mesh.geometry, unlit));
  cel.configure(CARTOON_PRESETS['1960s'], 80);
  cel.attach(root);
  cel.attach(root);
  assert.equal(cel.records.size, 1);
  assert.equal(mesh.material, material);
  assert.equal(material.map, texture);
  const shader = {
    uniforms: {},
    fragmentShader:
      '#include <common>\n#include <shadowmap_pars_fragment>\n#include <opaque_fragment>',
  };
  material.onBeforeCompile(shader);
  assert.equal(decalCalls, 1);
  assert.equal(shader.uniforms.decal.value, 1);
  assert.equal(shader.uniforms.cartoonStrength.value, 0.8);
  assert.equal(material.customProgramCacheKey(), 'custom-decal|cartoon-cel-v1');
  cel.suspend();
  assert.equal(material.onBeforeCompile, decal);
  assert.equal(material.customProgramCacheKey, key);
  assert.equal(cel.records.size, 0);
  cel.attach(root);
  material.dispose();
  assert.equal(cel.records.size, 0);
  assert.equal(material.onBeforeCompile, decal);
  cel.dispose();
  mesh.geometry.dispose();
  unlit.dispose();
  texture.dispose();
});
