import {
  CAMERA_FIELDS,
  normalizeCamera,
  CONTROL_FIELDS,
  normalizeControls,
  DEFAULT_BINDINGS,
  normalizeBindings,
  validBinding,
} from '../preferences.js';
import {gamepadPreferences, PAD_DEFAULTS} from '../gamepad-preferences.js';
import {touchPreferences} from '../touch-controls.js';

export const PROFILE_LIMIT = 5;
export const PROFILE_CODE_LIMIT = 20000;
const CAMERA_KEY = 'boost-circuit.camera-profiles.v1';
const CONTROL_KEY = 'boost-circuit.control-profiles.v1';
const name = (value) =>
  [...String(value || 'Profile')]
    .filter((c) => c.charCodeAt(0) >= 32 && !/[<>]/.test(c))
    .slice(0, 28)
    .join('')
    .trim() || 'Profile';
const copy = (value) => structuredClone(value);
export const CAMERA_PRESETS = Object.freeze([
  {
    id: 'balanced',
    name: 'Balanced',
    detail: 'Wide field awareness with a medium follow distance.',
    camera: normalizeCamera({
      fov: 110,
      distance: 270,
      height: 100,
      angle: -3,
      stiffness: 0.45,
      speedEffect: 0.5,
    }),
  },
  {
    id: 'close',
    name: 'Close control',
    detail: 'A closer view for ground dribbles and precise touches.',
    camera: normalizeCamera({
      fov: 105,
      distance: 240,
      height: 90,
      angle: -4,
      stiffness: 0.5,
      speedEffect: 0.25,
    }),
  },
  {
    id: 'wide',
    name: 'Field awareness',
    detail: 'A higher, wider view for positioning and team play.',
    camera: normalizeCamera({
      fov: 110,
      distance: 300,
      height: 120,
      angle: -4,
      stiffness: 0.4,
      speedEffect: 0.25,
    }),
  },
  {
    id: 'aerial',
    name: 'Aerial practice',
    detail: 'A firm follow camera with reduced speed movement.',
    camera: normalizeCamera({
      fov: 110,
      distance: 270,
      height: 100,
      angle: -4,
      stiffness: 0.7,
      speedEffect: 0,
    }),
  },
]);
const record = (value) =>
  value && typeof value === 'object' && !Array.isArray(value);
function finiteFields(value, fields) {
  return (
    record(value) &&
    fields.every(
      (f) =>
        Number.isFinite(value[f.key]) &&
        value[f.key] >= f.min &&
        value[f.key] <= f.max
    )
  );
}
export function validCamera(value) {
  return (
    finiteFields(value, CAMERA_FIELDS) &&
    ['classic', 'free'].includes(value.lookStyle)
  );
}
function validControls(value) {
  return (
    finiteFields(value, CONTROL_FIELDS) &&
    typeof value.invertPitch === 'boolean'
  );
}
const exactObject = (value, keys) =>
  record(value) && keys.every((k) => Object.hasOwn(value, k));
export function cleanControlProfile(device, value, {strict = false} = {}) {
  if (!['keyboard', 'controller', 'mobile'].includes(device) || !record(value))
    return null;
  if (device === 'keyboard') {
    if (
      strict &&
      (!validControls(value.controls) ||
        !exactObject(value.bindings, Object.keys(DEFAULT_BINDINGS)) ||
        Object.values(value.bindings).some((code) => !validBinding(code)))
    )
      return null;
    const bindings = normalizeBindings(value.bindings),
      controls = normalizeControls(value.controls);
    if (
      strict &&
      Object.keys(DEFAULT_BINDINGS).some(
        (key) => bindings[key] !== value.bindings[key]
      )
    )
      return null;
    return {bindings, controls};
  }
  if (device === 'controller') {
    if (
      strict &&
      (!validControls(value.controls) ||
        !record(value.gamepad) ||
        !exactObject(value.gamepad.buttons, Object.keys(PAD_DEFAULTS)))
    )
      return null;
    const gamepad = gamepadPreferences(value.gamepad),
      controls = normalizeControls(value.controls);
    if (strict && JSON.stringify(gamepad) !== JSON.stringify(value.gamepad)) {
      if (
        Object.keys(gamepad.buttons).some(
          (key) => gamepad.buttons[key] !== value.gamepad.buttons[key]
        ) ||
        [
          'steerAxis',
          'pitchAxis',
          'lookX',
          'lookY',
          'invertSteering',
          'invertLookY',
        ].some((key) => gamepad[key] !== value.gamepad[key])
      )
        return null;
    }
    return {gamepad, controls};
  }
  const touch = touchPreferences(value.touch);
  if (
    strict &&
    (!record(value.touch) ||
      Object.entries(touch).some(([key, v]) => value.touch[key] !== v))
  )
    return null;
  return {touch};
}
function cleanCameraSlots(value) {
  return Array.from({length: PROFILE_LIMIT}, (_, i) =>
    record(value?.[i]) && validCamera(value[i].camera)
      ? {name: name(value[i].name), camera: normalizeCamera(value[i].camera)}
      : null
  );
}
function cleanControlSlots(value) {
  return Object.fromEntries(
    ['keyboard', 'controller', 'mobile'].map((device) => [
      device,
      Array.from({length: PROFILE_LIMIT}, (_, i) => {
        const slot = value?.[device]?.[i],
          profile = cleanControlProfile(device, slot?.profile, {
            strict: true,
          });
        return profile ? {name: name(slot.name), profile} : null;
      }),
    ])
  );
}
export function createPrecisionProfiles(storage) {
  let camera = cleanCameraSlots([]),
    controls = cleanControlSlots({});
  const getStore = () => storage ?? globalThis.localStorage;
  try {
    camera = cleanCameraSlots(
      JSON.parse(getStore().getItem(CAMERA_KEY) || '[]')
    );
  } catch {}
  try {
    controls = cleanControlSlots(
      JSON.parse(getStore().getItem(CONTROL_KEY) || '{}')
    );
  } catch {}
  const persist = (key, value) => {
    try {
      getStore().setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  };
  function index(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= PROFILE_LIMIT)
      throw Error('Choose a profile slot from 1 to 5.');
    return slot;
  }
  return {
    cameras: () => copy(camera),
    controls: (device) => copy(controls[device] || []),
    saveCamera(slot, title, value) {
      index(slot);
      camera[slot] = {name: name(title), camera: normalizeCamera(value)};
      return persist(CAMERA_KEY, camera);
    },
    saveControls(device, slot, title, value) {
      index(slot);
      const profile = cleanControlProfile(device, value);
      if (!profile)
        throw Error('Choose keyboard, controller or mobile controls.');
      controls[device][slot] = {name: name(title), profile};
      return persist(CONTROL_KEY, controls);
    },
    deleteCamera(slot) {
      camera[index(slot)] = null;
      return persist(CAMERA_KEY, camera);
    },
    deleteControls(device, slot) {
      index(slot);
      if (!Object.hasOwn(controls, device))
        throw Error('Unknown control device.');
      controls[device][slot] = null;
      return persist(CONTROL_KEY, controls);
    },
    exportCamera(slot) {
      const profile = camera[index(slot)];
      if (!profile) throw Error('This camera slot is empty.');
      return JSON.stringify({
        format: 'boost-circuit-camera',
        version: 1,
        ...profile,
      });
    },
    importCamera(slot, text) {
      index(slot);
      if (typeof text !== 'string' || text.length > PROFILE_CODE_LIMIT)
        throw Error('Camera code is too large.');
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw Error('That camera code is not valid JSON.');
      }
      if (
        data?.format !== 'boost-circuit-camera' ||
        data.version !== 1 ||
        !validCamera(data.camera)
      )
        throw Error('That code is not a supported camera profile.');
      camera[slot] = {
        name: name(data.name),
        camera: normalizeCamera(data.camera),
      };
      return persist(CAMERA_KEY, camera);
    },
    exportControls(device, slot) {
      const profile = controls[device]?.[index(slot)];
      if (!profile) throw Error('This control slot is empty.');
      return JSON.stringify({
        format: 'boost-circuit-controls',
        version: 1,
        device,
        ...profile,
      });
    },
    importControls(device, slot, text) {
      index(slot);
      if (
        !Object.hasOwn(controls, device) ||
        typeof text !== 'string' ||
        text.length > PROFILE_CODE_LIMIT
      )
        throw Error('Control code is too large or has an unknown device.');
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw Error('That control code is not valid JSON.');
      }
      const profile = cleanControlProfile(device, data?.profile, {
        strict: true,
      });
      if (
        data?.format !== 'boost-circuit-controls' ||
        data.version !== 1 ||
        data.device !== device ||
        !profile
      )
        throw Error('That code does not match the selected control device.');
      controls[device][slot] = {name: name(data.name), profile};
      return persist(CONTROL_KEY, controls);
    },
  };
}
export function controlSnapshot(settings, device) {
  return cleanControlProfile(device, {
    controls: settings.controls,
    bindings: settings.bindings,
    gamepad: settings.gamepad,
    touch: settings.touch,
  });
}
