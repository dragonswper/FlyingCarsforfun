import test from 'node:test';
import assert from 'node:assert/strict';
import {Simulation, C} from '../dist/physics.js';
import {Vector3, Quaternion} from '../dist/vendor/three.module.js';
import {
  BALL_ACTIONS,
  applyBallControl,
  canPractice,
} from '../dist/precision-training/ball-controls.js';
import {
  validatePack,
  validateShot,
  encodePack,
  decodePack,
  captureShot,
  mirrorShot,
  randomizedShot,
  readPacks,
  writePacks,
  PACK_LIMITS,
} from '../dist/precision-training/packs.js';
import {CustomTrainingDirector} from '../dist/precision-training/director.js';
import {
  PracticeRewind,
  capturePractice,
  restorePractice,
} from '../dist/precision-training/state.js';
const world = () => new Simulation({mode: 'free'});
const pack = () => {
  const sim = world();
  sim.cars[0].p.set(3, C.carHeight, -20);
  sim.ball.p.set(2, C.ballRestHeight, -5);
  return {
    version: 1,
    name: 'Léa’s shots 🏁',
    description: 'An original training pack',
    shots: [captureShot(sim, 'Rolling finish')],
  };
};
const step = (sim, seconds, input = {}) => {
  for (let t = 0; t < seconds; t += C.step) sim.step(input, C.step);
};

test('all ball controls set real local ball state without changing career scores', () => {
  for (const action of BALL_ACTIONS) {
    const sim = world();
    const original = sim.ball.p.clone();
    assert.equal(applyBallControl(sim, action.id), true);
    assert.equal(sim.phase, 'playing');
    assert.deepEqual(sim.score, [0, 0]);
    assert.equal(sim.cars[0].touches, 0);
    assert.equal(sim.lastTouch, -1);
    assert.ok(
      [...sim.ball.p, ...sim.ball.v, ...sim.ball.spin].every(Number.isFinite)
    );
    if (action.id !== 'freeze')
      assert.ok(sim.ball.p.distanceTo(original) > 0.1);
    if (action.id === 'launch') assert.ok(sim.ball.v.y > 10);
    if (action.id === 'pass')
      assert.ok(sim.ball.v.dot(sim.cars[0].p.clone().sub(sim.ball.p)) > 0);
    if (action.id === 'dribble') assert.ok(sim.ball.p.y > sim.cars[0].p.y + 1);
    if (action.id === 'freeze') assert.equal(sim.ball.v.length(), 0);
    step(sim, 0.15);
    assert.ok([...sim.ball.p, ...sim.ball.v].every(Number.isFinite));
  }
});
test('training mutations reject dedicated, multiplayer, replay and network-owned worlds', () => {
  for (const options of [
    {mode: 'duel'},
    {mode: 'free', dedicated: true},
    {mode: 'free', arcade: 'range'},
    {mode: 'free', replay: true},
  ]) {
    const sim = new Simulation(options),
      before = sim.ball.p.toArray();
    assert.equal(canPractice(sim), false);
    assert.equal(applyBallControl(sim, 'possession'), false);
    assert.equal(capturePractice(sim), null);
    assert.throws(() => new CustomTrainingDirector(sim, pack()), /local solo/);
    assert.deepEqual(sim.ball.p.toArray(), before);
  }
  const sim = world();
  sim.cars[0].networkRole = 'guest';
  assert.equal(canPractice(sim), false);
  assert.equal(applyBallControl(sim, 'launch'), false);
});
test('bounded training codes preserve Unicode setups and reject damaged, malicious or oversized payloads', () => {
  const original = validatePack(pack()),
    code = encodePack(original);
  assert.match(code, /^BCT1\./);
  assert.deepEqual(decodePack(code), original);
  assert.throws(() => decodePack(code.slice(0, -1) + 'z'), /code/i);
  assert.throws(() => decodePack('x'.repeat(PACK_LIMITS.code + 1)), /large/);
  const invalid = pack();
  invalid.shots[0].car.q = [0, 0, 0, 0];
  assert.throws(() => validatePack(invalid), /rotation/);
  invalid.shots[0] = pack().shots[0];
  invalid.shots[0].ball.v = [Infinity, 0, 0];
  assert.throws(() => validatePack(invalid), /velocity/);
  assert.throws(
    () => validatePack({...pack(), shots: Array(25).fill(pack().shots[0])}),
    /1–24/
  );
  const extra = pack();
  extra.script = 'alert(1)';
  extra.shots[0].admin = true;
  assert.equal('script' in validatePack(extra), false);
  assert.equal('admin' in validatePack(extra).shots[0], false);
});
test('mirroring reflects poses, velocity and angular spin and round-trips exactly', () => {
  const shot = pack().shots[0];
  shot.car.q = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 1, 0), 0.7)
    .toArray();
  shot.ball.v = [3, 5, -8];
  shot.ball.spin = [1, 2, 3];
  const mirror = mirrorShot(shot);
  assert.equal(mirror.car.p[0], -shot.car.p[0]);
  assert.equal(mirror.ball.v[0], -3);
  assert.deepEqual(mirror.ball.spin, [1, -2, -3]);
  assert.deepEqual(mirrorShot(mirror), validateShot(shot));
  const a = randomizedShot(shot, {amount: 2, seed: 32}),
    b = randomizedShot(shot, {amount: 2, seed: 32});
  assert.deepEqual(a, b);
  assert.notDeepEqual(randomizedShot(shot, {amount: 2, seed: 33}), a);
  assert.ok(Math.abs(a.ball.p[0] - shot.ball.p[0]) <= 2);
});
test('custom attempts require an actual player touch and restart clears held mechanics', () => {
  const sim = world(),
    director = new CustomTrainingDirector(sim, pack());
  sim.score[0] = 1;
  director.step(0.1);
  assert.equal(director.status, 'running');
  sim.lastTouch = 0;
  sim.cars[0].touches = 1;
  director.step(0.1);
  assert.equal(director.status, 'result');
  assert.equal(director.outcome.success, true);
  assert.equal(director.completed.size, 1);
  const attempt = director.attempt;
  sim.cars[0].jumpHeld = true;
  sim.cars[0].hasJumped = true;
  director.reset();
  assert.equal(director.attempt, attempt + 1);
  assert.equal(sim.cars[0].jumpHeld, false);
  assert.equal(sim.cars[0].hasJumped, false);
  assert.deepEqual(sim.score, [0, 0]);
  assert.equal(sim.cars[0].touches, 0);
  assert.equal(director.time, 0);
});
test('a training pack changes shots, mirrors retries and varies only within the authored bound', () => {
  const p = pack();
  p.shots.push({...structuredClone(p.shots[0]), name: 'Second shot'});
  const sim = world(),
    director = new CustomTrainingDirector(sim, p, {
      mirror: true,
      randomization: 1,
    });
  assert.equal(director.currentShot.car.p[0], -3);
  const first = director.currentShot.ball.p;
  director.reset();
  assert.notDeepEqual(director.currentShot.ball.p, first);
  assert.equal(director.next(), true);
  assert.equal(director.index, 1);
  assert.equal(director.next(), false);
  assert.equal(director.previous(), true);
  assert.equal(director.index, 0);
});
test('rewind restores actual body, clock, boost-pad and touch state then reproduces the next physics step', () => {
  const sim = world(),
    film = new PracticeRewind({seconds: 3, hz: 30});
  for (let i = 0; i < 480; i++) {
    sim.step({throttle: 0.8, steer: 0.1}, C.step);
    film.record(sim);
  }
  assert.ok(film.available > 2.9 && film.frames.length <= 92);
  const restored = film.rewind(sim, 2);
  assert.ok(restored.seconds >= 1.99);
  assert.ok(sim.elapsed < 2.1);
  const snapshot = capturePractice(sim);
  sim.step({throttle: 0.2, steer: -0.2}, C.step);
  const expected = {car: sim.cars[0].p.toArray(), ball: sim.ball.p.toArray()};
  assert.equal(restorePractice(sim, snapshot), true);
  sim.step({throttle: 0.2, steer: -0.2}, C.step);
  assert.deepEqual(sim.cars[0].p.toArray(), expected.car);
  assert.deepEqual(sim.ball.p.toArray(), expected.ball);
  assert.ok(film.frames.every((f) => f.time <= sim.elapsed));
  const bad = structuredClone(snapshot);
  bad.car.boost = '100';
  assert.equal(restorePractice(sim, bad), false);
  bad.car.boost = 100;
  bad.car.q.value = [0, 0, 0, 0];
  assert.equal(restorePractice(sim, bad), false);
});
test('rewind metadata resumes the same custom attempt and cannot cross a retry boundary', () => {
  const sim = world(),
    director = new CustomTrainingDirector(sim, pack()),
    film = new PracticeRewind();
  for (let i = 0; i < 480; i++) {
    sim.step({}, C.step);
    director.step(C.step);
    film.record(sim, director.metadata());
  }
  const restored = film.rewind(sim, 2);
  assert.equal(director.rewind(restored.metadata), true);
  assert.ok(Math.abs(director.time - sim.elapsed) < 1e-7);
  director.reset();
  assert.equal(director.rewind(restored.metadata), false);
  film.clear();
  assert.equal(film.available, 0);
  assert.equal(film.rewind(sim), null);
});
test('damaged and unavailable local storage leave training usable without claiming persistence', () => {
  const unavailable = {
    getItem() {
      throw Error('blocked');
    },
    setItem() {
      throw Error('blocked');
    },
  };
  assert.deepEqual(readPacks(unavailable), []);
  assert.equal(writePacks([pack()], unavailable), false);
  let raw;
  const storage = {getItem: () => raw, setItem: (_, value) => (raw = value)};
  assert.equal(writePacks([pack()], storage), true);
  assert.equal(readPacks(storage).length, 1);
  raw = JSON.stringify([pack(), {version: 99}, null]);
  assert.equal(readPacks(storage).length, 1);
  raw = 'broken';
  assert.deepEqual(readPacks(storage), []);
});
