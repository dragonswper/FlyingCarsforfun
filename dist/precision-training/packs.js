import {C, clamp, clampToPitch} from '../constants.js';
import {canPractice} from './ball-controls.js';

export const PACK_KEY = 'boost-circuit.training-packs.v1';
export const PACK_LIMITS = Object.freeze({
  packs: 16,
  shots: 24,
  bytes: 48000,
  code: 65000,
});
const fail = (message) => {
  throw Error(message);
};
const scalar = (value, min, max, label) =>
  Number.isFinite(value) && value >= min && value <= max
    ? value
    : fail(`${label} is outside the allowed range.`);
const text = (value, max, fallback) =>
  typeof value === 'string'
    ? value
        .trim()
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .slice(0, max) || fallback
    : fallback;
function vector(value, limit, label) {
  if (!Array.isArray(value) || value.length !== 3)
    fail(`${label} needs three numbers.`);
  return value.map((n) => scalar(n, -limit, limit, label));
}
function position(value, car = false) {
  const p = vector(value, 100, 'Position');
  scalar(p[0], -C.halfWidth + 1.6, C.halfWidth - 1.6, 'Field X');
  scalar(p[2], -C.halfLength + 1.6, C.halfLength - 1.6, 'Field Z');
  scalar(p[1], car ? 0 : C.ballRestHeight, C.height - 1.2, 'Height');
  return p;
}
export function validateShot(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    fail('Invalid shot.');
  const car = raw.car,
    ball = raw.ball;
  if (!car || !ball) fail('Each shot needs a car and ball setup.');
  const q = car.q;
  if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite))
    fail('Invalid car rotation.');
  const length = Math.hypot(...q);
  if (length < 0.5 || length > 1.5) fail('Invalid car rotation.');
  return {
    name: text(raw.name, 40, `Shot ${index + 1}`),
    objective: ['goal', 'touch', 'aerial', 'save'].includes(raw.objective)
      ? raw.objective
      : 'goal',
    limit: scalar(raw.limit ?? 18, 5, 60, 'Shot time'),
    minHeight: scalar(raw.minHeight ?? 3, 1, 15, 'Aerial height'),
    car: {
      p: position(car.p, true),
      q: q.map((n) => n / length),
      v: vector(car.v ?? [0, 0, 0], C.maxSpeed, 'Car velocity'),
      boost: scalar(car.boost ?? 100, 0, 100, 'Boost'),
    },
    ball: {
      p: position(ball.p),
      v: vector(ball.v ?? [0, 0, 0], C.ballMaxSpeed, 'Ball velocity'),
      spin: vector(ball.spin ?? [0, 0, 0], C.ballMaxSpin, 'Ball spin'),
    },
  };
}
export function validatePack(raw) {
  if (
    !raw ||
    raw.version !== 1 ||
    !Array.isArray(raw.shots) ||
    raw.shots.length < 1 ||
    raw.shots.length > PACK_LIMITS.shots
  )
    fail('A pack needs 1–24 shots and version 1.');
  const pack = {
    version: 1,
    name: text(raw.name, 48, 'My training pack'),
    description: text(raw.description, 160, ''),
    shots: raw.shots.map(validateShot),
  };
  if (new TextEncoder().encode(JSON.stringify(pack)).length > PACK_LIMITS.bytes)
    fail('Training pack is too large.');
  return pack;
}
function checksum(bytes) {
  let h = 2166136261;
  for (const byte of bytes) {
    h ^= byte;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function encodePack(raw) {
  const bytes = new TextEncoder().encode(JSON.stringify(validatePack(raw)));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `BCT1.${btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}.${checksum(bytes)}`;
}
export function decodePack(value) {
  if (typeof value !== 'string' || value.length > PACK_LIMITS.code)
    fail('Training code is too large.');
  const parts = value.trim().split('.');
  if (
    parts.length !== 3 ||
    parts[0] !== 'BCT1' ||
    !/^[-_a-zA-Z0-9]+$/.test(parts[1]) ||
    !/^[a-f0-9]{8}$/.test(parts[2])
  )
    fail('Use a complete BCT1 training code.');
  try {
    const binary = atob(parts[1].replaceAll('-', '+').replaceAll('_', '/'));
    if (binary.length > PACK_LIMITS.bytes) fail('Training pack is too large.');
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    if (checksum(bytes) !== parts[2])
      fail('Training code is incomplete or damaged.');
    return validatePack(
      JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
    );
  } catch (error) {
    if (
      error.message?.startsWith('Training') ||
      error.message?.startsWith('A pack')
    )
      throw error;
    fail('Training code contains an invalid pack.');
  }
}
export function captureShot(sim, name = 'My shot') {
  if (!canPractice(sim)) fail('Capture shots in local solo free play.');
  const car = sim.cars[0];
  return validateShot({
    name,
    objective: 'goal',
    limit: 18,
    car: {
      p: car.p.toArray(),
      q: car.q.toArray(),
      v: car.v.toArray(),
      boost: car.boost,
    },
    ball: {
      p: sim.ball.p.toArray(),
      v: sim.ball.v.toArray(),
      spin: sim.ball.spin.toArray(),
    },
  });
}
export function mirrorShot(raw) {
  const shot = validateShot(raw);
  shot.car.p[0] *= -1;
  shot.car.v[0] *= -1;
  shot.car.q[1] *= -1;
  shot.car.q[2] *= -1;
  shot.ball.p[0] *= -1;
  shot.ball.v[0] *= -1;
  shot.ball.spin[1] *= -1;
  shot.ball.spin[2] *= -1;
  return shot;
}
export function randomizedShot(
  raw,
  {mirror = false, amount = 0, seed = 1} = {}
) {
  const shot = mirror ? mirrorShot(raw) : validateShot(raw);
  amount = clamp(Number(amount) || 0, 0, 3);
  let state = Number.isSafeInteger(seed) ? seed >>> 0 : 1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  };
  shot.ball.p[0] += random() * 2 * amount;
  shot.ball.p[2] += random() * 2 * amount;
  const p = {x: shot.ball.p[0], z: shot.ball.p[2]};
  clampToPitch(p, 1.6);
  shot.ball.p[0] = p.x;
  shot.ball.p[2] = p.z;
  if (amount) {
    shot.ball.v[0] = clamp(
      shot.ball.v[0] + random() * amount,
      -C.ballMaxSpeed,
      C.ballMaxSpeed
    );
    shot.ball.v[2] = clamp(
      shot.ball.v[2] + random() * amount,
      -C.ballMaxSpeed,
      C.ballMaxSpeed
    );
  }
  return validateShot(shot);
}
export function readPacks(storage) {
  try {
    const raw = JSON.parse(
      (storage ?? globalThis.localStorage).getItem(PACK_KEY) || '[]'
    );
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, PACK_LIMITS.packs).flatMap((value) => {
      try {
        return [validatePack(value)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}
export function writePacks(packs, storage) {
  if (!Array.isArray(packs) || packs.length > PACK_LIMITS.packs)
    fail('Keep up to 16 saved packs.');
  const clean = packs.map(validatePack);
  try {
    (storage ?? globalThis.localStorage).setItem(
      PACK_KEY,
      JSON.stringify(clean)
    );
    return true;
  } catch {
    return false;
  }
}
