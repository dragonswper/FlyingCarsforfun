import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../dist/vendor/three.module.js';
import {
  CAMERA_DEFAULTS,
  CONTROL_DEFAULTS,
  DEFAULT_BINDINGS,
  normalizeCamera,
} from '../dist/preferences.js';
import {gamepadPreferences} from '../dist/gamepad-preferences.js';
import {touchPreferences} from '../dist/touch-controls.js';
import {
  CAMERA_PRESETS,
  createPrecisionProfiles,
  controlSnapshot,
  PROFILE_CODE_LIMIT,
} from '../dist/precision-ui/profiles.js';
import {cameraPreviewPose} from '../dist/precision-ui/camera-preview.js';
import {
  HitboxOverlay,
  hitboxMetrics,
} from '../dist/precision-ui/hitbox-view.js';
import {
  teammateBoostStates,
  TeammateBoostLayer,
} from '../dist/precision-ui/teammate-boost.js';
import {hitboxGeometry, HITBOX_FAMILIES} from '../dist/hitboxes.js';
const memory = () => {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) || null,
    setItem: (key, value) => data.set(key, String(value)),
  };
};
const settings = () => ({
  camera: {...CAMERA_DEFAULTS},
  controls: {...CONTROL_DEFAULTS},
  bindings: {...DEFAULT_BINDINGS},
  gamepad: gamepadPreferences(),
  touch: touchPreferences(),
  adminSecret: 'never-export',
  username: 'Private name',
});

test('camera presets change the production chase view without mutating the supplied camera settings', () => {
  const close = CAMERA_PRESETS.find((p) => p.id === 'close'),
    wide = CAMERA_PRESETS.find((p) => p.id === 'wide');
  const saved = structuredClone(close.camera),
    a = cameraPreviewPose(Object.freeze(saved)),
    b = cameraPreviewPose(wide.camera);
  assert.deepEqual(saved, close.camera);
  assert.ok(a.position.every(Number.isFinite));
  assert.ok(b.position.every(Number.isFinite));
  assert.ok(Math.hypot(...b.position) > Math.hypot(...a.position));
  assert.ok(b.horizontalFov > a.horizontalFov);
  const portrait = cameraPreviewPose(wide.camera, {aspect: 390 / 844}),
    landscape = cameraPreviewPose(wide.camera, {aspect: 844 / 390});
  assert.ok(portrait.verticalFov > landscape.verticalFov);
  assert.equal(portrait.settings.distance, wide.camera.distance);
});

test('saved camera codes survive a browser-store round trip and copies cannot mutate stored profiles', () => {
  const storage = memory(),
    first = createPrecisionProfiles(storage),
    value = normalizeCamera({distance: 330, height: 140, angle: -6});
  assert.equal(first.saveCamera(2, 'Ground / aerial', value), true);
  const code = first.exportCamera(2),
    other = createPrecisionProfiles(memory());
  assert.equal(other.importCamera(0, code), true);
  assert.deepEqual(other.cameras()[0].camera, value);
  const copy = other.cameras();
  copy[0].camera.fov = 1;
  assert.equal(other.cameras()[0].camera.fov, 110);
  assert.deepEqual(createPrecisionProfiles(storage).cameras()[2].camera, value);
});

test('malformed, oversized and out-of-range camera imports leave the existing slot intact', () => {
  const store = createPrecisionProfiles(memory());
  store.saveCamera(0, 'Keep this', CAMERA_DEFAULTS);
  const before = store.exportCamera(0);
  for (const text of [
    '{bad',
    'x'.repeat(PROFILE_CODE_LIMIT + 1),
    JSON.stringify({
      format: 'boost-circuit-camera',
      version: 999,
      camera: CAMERA_DEFAULTS,
    }),
    JSON.stringify({
      format: 'boost-circuit-camera',
      version: 1,
      camera: {...CAMERA_DEFAULTS, fov: 999},
    }),
  ]) {
    assert.throws(() => store.importCamera(0, text));
    assert.equal(store.exportCamera(0), before);
  }
  assert.throws(() => store.saveCamera(5, 'Invalid', CAMERA_DEFAULTS));
  assert.throws(() => store.importCamera(-1, before));
});

test('keyboard, controller and touch profiles stay separate and exported data excludes unrelated settings', () => {
  const s = settings(),
    store = createPrecisionProfiles(memory());
  for (const device of ['keyboard', 'controller', 'mobile']) {
    assert.equal(
      store.saveControls(device, 1, device, controlSnapshot(s, device)),
      true
    );
    const code = store.exportControls(device, 1);
    assert.equal(code.includes('adminSecret'), false);
    assert.equal(code.includes('never-export'), false);
    assert.equal(code.includes('username'), false);
    const next = createPrecisionProfiles(memory());
    next.importControls(device, 0, code);
    assert.deepEqual(
      next.controls(device)[0].profile,
      controlSnapshot(s, device)
    );
    for (const other of ['keyboard', 'controller', 'mobile'].filter(
      (d) => d !== device
    ))
      assert.equal(next.controls(other)[0], null);
  }
  assert.deepEqual(Object.keys(store.controls('mobile')[1].profile), ['touch']);
  assert.deepEqual(Object.keys(store.controls('controller')[1].profile), [
    'gamepad',
    'controls',
  ]);
});

test('import rejects conflicting buttons, invalid axes, mismatched device and invalid touch sensitivity', () => {
  const s = settings(),
    store = createPrecisionProfiles(memory());
  store.saveControls(
    'controller',
    0,
    'Original',
    controlSnapshot(s, 'controller')
  );
  const before = store.exportControls('controller', 0),
    duplicate = JSON.parse(before);
  duplicate.profile.gamepad.buttons.boost =
    duplicate.profile.gamepad.buttons.jump;
  const axis = JSON.parse(before);
  axis.profile.gamepad.lookX = 100;
  for (const value of [duplicate, axis]) {
    assert.throws(() =>
      store.importControls('controller', 0, JSON.stringify(value))
    );
    assert.equal(store.exportControls('controller', 0), before);
  }
  assert.throws(() => store.importControls('keyboard', 0, before));
  const touch = {
    format: 'boost-circuit-controls',
    version: 1,
    device: 'mobile',
    profile: {touch: {...touchPreferences(), sensitivity: 99}},
  };
  assert.throws(() => store.importControls('mobile', 0, JSON.stringify(touch)));
});

test('blocked browser storage preserves the current-visit profile while reporting persistence failure', () => {
  const blocked = {
      getItem() {
        throw Error('blocked');
      },
      setItem() {
        throw Error('blocked');
      },
    },
    profiles = createPrecisionProfiles(blocked);
  assert.equal(profiles.saveCamera(0, 'This visit', CAMERA_DEFAULTS), false);
  assert.equal(profiles.cameras()[0].name, 'This visit');
  assert.equal(
    profiles.saveControls(
      'mobile',
      0,
      'Touch',
      controlSnapshot(settings(), 'mobile')
    ),
    false
  );
  assert.ok(profiles.controls('mobile')[0]);
  assert.equal(createPrecisionProfiles(blocked).cameras()[0], null);
  assert.equal(profiles.deleteCamera(0), false);
  assert.equal(profiles.cameras()[0], null);
});

test('the garage overlay uses collision-family dimensions, origin offset and actual car orientation', () => {
  const scene = new T.Scene(),
    overlay = new HitboxOverlay(scene);
  for (const family of Object.values(HITBOX_FAMILIES)) {
    const car = {
      hitbox: family.index,
      p: new T.Vector3(3, 2, -4),
      q: new T.Quaternion().setFromAxisAngle(
        new T.Vector3(0, 1, 0),
        Math.PI / 2
      ),
      demoTime: 0,
    };
    overlay.update(car, null, true);
    overlay.root.updateMatrixWorld(true);
    const params = overlay.fill.geometry.parameters;
    assert.equal(params.width, family.width);
    assert.equal(params.height, family.height);
    assert.equal(params.depth, family.length);
    assert.deepEqual(overlay.offset.position.toArray(), [
      family.offset.x,
      family.offset.y,
      family.offset.z,
    ]);
    const actual = overlay.fill.getWorldPosition(new T.Vector3()),
      expected = new T.Vector3(
        family.offset.x,
        family.offset.y,
        family.offset.z
      )
        .applyQuaternion(car.q)
        .add(car.p);
    assert.ok(actual.distanceTo(expected) < 1e-9);
    assert.ok(overlay.root.quaternion.angleTo(car.q) < 1e-8);
  }
  overlay.update({demoTime: 2}, null, true);
  assert.equal(overlay.root.visible, false);
  overlay.dispose();
  assert.equal(scene.children.length, 0);
});

test('hitbox measurements match physical metres and teammate indicators exclude opponents and neutral spectators', () => {
  const dimensions = hitboxGeometry('dominus'),
    metrics = hitboxMetrics('dominus');
  assert.equal(metrics.lengthCm, Math.round(dimensions.length * 1000) / 10);
  const sim = {
    cars: [
      {id: 0, team: 0, boost: 100},
      {id: 1, team: 1, boost: 83},
      {id: 2, team: 0, boost: 27},
      {id: 3, team: 0, boost: 1000},
      {id: 4, team: 0, boost: 50, demoTime: 1},
      {id: 5, team: 0, boost: 20, disconnected: true},
    ],
  };
  assert.deepEqual(teammateBoostStates(sim, 0), [
    {id: 2, team: 0, boost: 27},
    {id: 3, team: 0, boost: 100},
  ]);
  assert.deepEqual(teammateBoostStates(sim, null), []);
  assert.deepEqual(teammateBoostStates(sim, 99), []);
  assert.deepEqual(teammateBoostStates(sim, 1), []);
});

test('a spectator simulation cannot inherit blue-team boost indicators while view ownership is unset', () => {
  const container = {
    ownerDocument: {
      createElement() {
        throw Error('A spectator must not allocate a boost label.');
      },
    },
  };
  const layer = new TeammateBoostLayer(container),
    camera = new T.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  camera.position.z = 10;
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const cars = [
      {id: 0, team: 0, boost: 10},
      {id: 1, team: 0, boost: 50},
    ],
    sim = {localPlayerId: null, cars};
  const view = {
    viewport: {width: 600, height: 400},
    camera,
    cars: new Map(
      cars.map((c) => [
        c.id,
        {root: {visible: true, position: new T.Vector3()}},
      ])
    ),
  };
  layer.update(view, sim);
  assert.equal(layer.labels.size, 0);
});
