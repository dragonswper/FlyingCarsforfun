import test from 'node:test';
import assert from 'node:assert/strict';
import {FrameTimings} from '../dist/frame-timings.js';
import {RenderPacer, graphicsProfile} from '../dist/performance.js';
import {resolveCartoon} from '../dist/graphics/cartoon-presets.js';
import {
  graphicsPreset,
  currentGraphicsPreset,
} from '../dist/settings/graphics-presets.js';
import {renderingPreferences} from '../dist/render-settings.js';
import {GameView} from '../dist/scene.js';

test('frame timings retain real stalls, reject invalid samples and stay bounded', () => {
  const history = new FrameTimings(20);
  for (let i = 0; i < 18; i++) history.observe(1 / 60);
  history.observe(0.4);
  history.observe(0.25);
  const before = history.snapshot();
  assert.equal(before.samples, 20);
  assert.equal(before.p95Ms, 250);
  assert.ok(
    before.meanMs > 40,
    'do not clip visible stalls to the animation step'
  );
  for (const invalid of [0, -1, Infinity, NaN]) history.observe(invalid);
  assert.deepEqual(history.snapshot(), before);
  for (let i = 0; i < 100; i++) history.observe(1 / 60);
  assert.equal(history.count, 20);
  assert.ok(Math.abs(history.snapshot().p95Ms - 1000 / 60) < 0.001);
  history.reset();
  assert.deepEqual(history.snapshot(), {samples: 0, meanMs: null, p95Ms: null});
  const pacer = new RenderPacer({limit: 60});
  pacer.draw(0);
  pacer.draw(400);
  assert.equal(pacer.rawDt, 0.4);
  assert.equal(pacer.dt, 0.1);
});
test('quick graphics presets preserve the look and identify manual overrides honestly', () => {
  const current = {
    quality: 'high',
    camera: {fov: 110},
    rendering: renderingPreferences({
      cartoon: '1970s',
      cartoonStrength: 65,
      exposure: 1.3,
      motion: 'reduced',
    }),
  };
  const original = JSON.stringify(current);
  for (const id of ['performance', 'balanced', 'quality']) {
    const selected = graphicsPreset(id, current);
    assert.equal(currentGraphicsPreset(selected), id);
    assert.equal(selected.rendering.cartoon, '1970s');
    assert.equal(selected.rendering.cartoonStrength, 65);
    assert.equal(selected.rendering.exposure, 1.3);
    assert.equal(selected.rendering.motion, 'reduced');
    selected.rendering.resolutionScale = 105;
    assert.equal(currentGraphicsPreset(selected), 'custom');
  }
  assert.equal(JSON.stringify(current), original);
  assert.equal(
    graphicsPreset('performance', current, {mobile: true}).rendering
      .resolutionScale,
    80
  );
  assert.equal(graphicsPreset('__proto__', current), null);
});
test('mobile identity survives manual quality choices for automatic cartoon detail', () => {
  for (const mode of ['auto', 'low', 'balanced', 'high', 'ultra', 'mobile']) {
    const profile = graphicsProfile(mode, 1, true);
    assert.equal(profile.mobile, true);
    assert.equal(resolveCartoon({cartoon: '1980s'}, profile).detail, 'light');
  }
  assert.equal(
    resolveCartoon({cartoon: '1980s'}, graphicsProfile('high')).detail,
    'full'
  );
});
test('unchanged viewport does not reset the canvas while real CSS/DPR changes allocate once', () => {
  const prior = globalThis.window;
  globalThis.window = {innerWidth: 1000, innerHeight: 650};
  try {
    let allocations = 0,
      projections = 0;
    const context = {
      pixelRatio: 0.5,
      renderer: {
        domElement: {width: 500, height: 325},
        getPixelRatio: () => 0.5,
        setDrawingBufferSize(w, h, r) {
          allocations++;
          this.domElement.width = Math.floor(w * r);
          this.domElement.height = Math.floor(h * r);
        },
      },
      camera: {aspect: 1000 / 650, updateProjectionMatrix: () => projections++},
    };
    GameView.prototype.resize.call(context);
    assert.equal(allocations, 1);
    GameView.prototype.resize.call(context);
    assert.equal(allocations, 1);
    assert.equal(projections, 0);
    window.innerWidth = 1001;
    GameView.prototype.resize.call(context);
    assert.equal(
      allocations,
      2,
      'logical size changes matter even when physical pixel size rounds identically'
    );
    assert.equal(projections, 1);
    GameView.prototype.resize.call(context);
    assert.equal(allocations, 2);
  } finally {
    if (prior === undefined) delete globalThis.window;
    else globalThis.window = prior;
  }
});
