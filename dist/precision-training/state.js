import {canPractice} from './ball-controls.js';

const WORLD_FIELDS = [
  'elapsed',
  'remaining',
  'phaseTime',
  'clockStarted',
  'lastTouch',
  'lastTouchTime',
  'overtime',
  'trainingIndex',
  'trainingHits',
  'shotTime',
  'goAt',
  'kickoffs',
  'recordTime',
];
function captureBody(body) {
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    if (value?.isVector3 || value?.isQuaternion)
      out[key] = {
        type: value.isQuaternion ? 'q' : 'v',
        value: value.toArray(),
      };
    else if (
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean' ||
      (typeof value === 'string' && value.length < 80)
    )
      out[key] = value;
  }
  return out;
}
function validBody(target, state) {
  if (!state || typeof state !== 'object' || Object.keys(state).length > 128)
    return false;
  for (const [key, value] of Object.entries(state)) {
    if (!Object.hasOwn(target, key)) continue;
    if (value && typeof value === 'object') {
      const length = value.type === 'q' ? 4 : value.type === 'v' ? 3 : 0;
      if (
        !length ||
        !Array.isArray(value.value) ||
        value.value.length !== length ||
        !value.value.every((n) => Number.isFinite(n) && Math.abs(n) <= 10000) ||
        !target[key]?.fromArray
      )
        return false;
      if (value.type === 'q' && Math.abs(Math.hypot(...value.value) - 1) > 0.01)
        return false;
    } else if (
      typeof value !== typeof target[key] ||
      (typeof value === 'number' &&
        (!Number.isFinite(value) || Math.abs(value) > 1e8)) ||
      (typeof value === 'string' && value.length > 80) ||
      !['number', 'boolean', 'string'].includes(typeof value)
    )
      return false;
  }
  return state.p?.type === 'v' && state.q?.type === 'q';
}
function restoreBody(target, state) {
  for (const [key, value] of Object.entries(state)) {
    if (!Object.hasOwn(target, key)) continue;
    if (value && typeof value === 'object') target[key].fromArray(value.value);
    else target[key] = value;
  }
}
export function capturePractice(sim, metadata = null) {
  if (!canPractice(sim)) return null;
  return {
    time: sim.elapsed,
    car: captureBody(sim.cars[0]),
    ball: captureBody(sim.ball),
    score: [...sim.score],
    fields: Object.fromEntries(WORLD_FIELDS.map((key) => [key, sim[key]])),
    pads: sim.pads.map((p) => p.timer),
    touchHistory: structuredClone(sim.touchHistory || []),
    metadata: structuredClone(metadata),
  };
}
export function restorePractice(sim, frame) {
  if (
    !canPractice(sim) ||
    !frame ||
    !Number.isFinite(frame.time) ||
    frame.time < 0 ||
    frame.time > 86400 ||
    !validBody(sim.cars[0], frame.car) ||
    !validBody(sim.ball, frame.ball) ||
    frame.car.id !== sim.cars[0].id ||
    !Array.isArray(frame.pads) ||
    frame.pads.length !== sim.pads.length ||
    frame.pads.some((n) => !Number.isFinite(n) || n < 0 || n > 10) ||
    !Array.isArray(frame.score) ||
    frame.score.length !== 2 ||
    frame.score.some((n) => !Number.isSafeInteger(n) || n < 0 || n > 10000)
  )
    return false;
  if (
    !Array.isArray(frame.touchHistory) ||
    frame.touchHistory.length > 12 ||
    frame.touchHistory.some(
      (t) =>
        !t ||
        !Number.isInteger(t.id) ||
        t.id < 0 ||
        t.id > 7 ||
        ![0, 1].includes(t.team) ||
        !Number.isFinite(t.time) ||
        t.time < 0 ||
        t.time > frame.time
    )
  )
    return false;
  if (
    !frame.fields ||
    WORLD_FIELDS.some(
      (key) =>
        (frame.fields[key] !== undefined &&
          !['number', 'boolean'].includes(typeof frame.fields[key])) ||
        (typeof frame.fields[key] === 'number' &&
          !Number.isFinite(frame.fields[key]))
    )
  )
    return false;
  restoreBody(sim.cars[0], frame.car);
  restoreBody(sim.ball, frame.ball);
  for (const key of WORLD_FIELDS) sim[key] = frame.fields[key];
  sim.elapsed = frame.time;
  sim.score = [...frame.score];
  sim.phase = 'playing';
  sim.events.length = 0;
  sim.replay.length = 0;
  sim.touchHistory = Array.isArray(frame.touchHistory)
    ? structuredClone(frame.touchHistory).slice(-12)
    : [];
  sim.pads.forEach((pad, i) => (pad.timer = frame.pads[i]));
  sim.scoring?.reset();
  sim.prediction?.invalidate();
  return true;
}
// At most twelve seconds at 30 Hz. The ring is local and never enters replays,
// friend payloads, ranked results, pack codes or exported account data.
export class PracticeRewind {
  constructor({seconds = 12, hz = 30} = {}) {
    this.seconds = Math.max(2, Math.min(12, seconds));
    this.hz = Math.max(5, Math.min(30, hz));
    this.frames = [];
    this.sim = null;
    this.next = 0;
  }
  clear() {
    this.frames.length = 0;
    this.sim = null;
    this.next = 0;
  }
  record(sim, metadata = null) {
    if (!canPractice(sim)) {
      this.clear();
      return false;
    }
    if (this.sim !== sim || sim.elapsed < (this.frames.at(-1)?.time ?? 0)) {
      this.clear();
      this.sim = sim;
    }
    if (sim.elapsed + 1e-7 < this.next) return false;
    const frame = capturePractice(sim, metadata);
    if (!frame) return false;
    this.frames.push(frame);
    this.next = sim.elapsed + 1 / this.hz;
    while (
      this.frames.length > Math.ceil(this.seconds * this.hz) + 2 ||
      (this.frames.length > 1 &&
        this.frames[0].time < sim.elapsed - this.seconds)
    )
      this.frames.shift();
    return true;
  }
  rewind(sim, seconds = 3) {
    if (
      this.sim !== sim ||
      this.frames.length < 2 ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    )
      return null;
    const target = sim.elapsed - Math.min(this.seconds, seconds);
    let index = this.frames.findLastIndex(
      (frame) => frame.time <= target + 1e-7
    );
    if (index < 0) index = 0;
    const frame = this.frames[index];
    if (!restorePractice(sim, frame)) return null;
    this.frames.length = index + 1;
    this.next = frame.time + 1 / this.hz;
    return {
      seconds: Math.max(
        0,
        target + Math.min(this.seconds, seconds) - frame.time
      ),
      metadata: structuredClone(frame.metadata),
    };
  }
  get available() {
    return this.frames.length > 1
      ? this.frames.at(-1).time - this.frames[0].time
      : 0;
  }
}
