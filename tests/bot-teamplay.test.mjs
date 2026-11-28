import test from 'node:test';
import assert from 'node:assert/strict';
import {Simulation, C} from '../dist/physics.js';
import {botInput, teamAssignments, choosePassTarget} from '../dist/bots.js';
import {Vector3} from '../dist/vendor/three.module.js';
function world() {
  const s = new Simulation({mode: 'standard', difficulty: 'expert'});
  s.phase = 'playing';
  s.elapsed = 10;
  s.clockStarted = true;
  s.goAt = undefined;
  for (const c of s.cars) {
    c.q.identity();
    c.p.set((c.id - 2) * 12, C.carHeight, c.team ? 35 : -35);
    c.v.set(0, 0, 0);
    c.grounded = true;
    c.boost = 65;
  }
  s.ball.p.set(0, C.ballRestHeight, 0);
  s.ball.v.set(0, 0, 0);
  s.prediction.invalidate();
  return s;
}

test('three-player rotations keep one challenger and a distinct deepest last man, including human teammates', () => {
  const s = world();
  s.cars[0].p.set(-10, C.carHeight, -15);
  s.cars[1].p.set(0, C.carHeight, -2);
  s.cars[2].p.set(12, C.carHeight, -29);
  s.cars[1].bot = false;
  const roles = teamAssignments(s, 0);
  assert.equal(roles.striker, 1);
  assert.equal(roles.last, 2);
  for (const car of s.cars.filter((c) => c.team === 0)) botInput(car, s);
  assert.equal(
    s.cars.filter((c) => c.team === 0 && c.botState.role === 'attack').length,
    1
  );
  assert.equal(s.cars[2].botState.teamRole, 'last-man');
  assert.ok(s.cars[2].botState.target.z <= -24);
});

test('advanced bots can select an open forward passing lane, and reject one covered by an opponent', () => {
  const s = world(),
    car = s.cars[1],
    hit = new Vector3(0, 1, 12);
  car.p.set(0, C.carHeight, 7);
  s.cars[0].p.set(10, C.carHeight, 27);
  s.cars[2].p.set(-20, C.carHeight, -30);
  s.cars[3].p.set(0, C.carHeight, 47);
  s.cars[4].p.set(30, C.carHeight, -20);
  s.cars[5].p.set(-30, C.carHeight, -20);
  const pass = choosePassTarget(car, s, hit);
  assert.ok(pass && pass.x > 8 && pass.z > 20);
  s.cars[4].p.set(5, C.carHeight, 19.5);
  assert.equal(choosePassTarget(car, s, hit), null);
});

test('an out-of-position challenger shadows a close opponent back toward its own goal', () => {
  const s = world(),
    car = s.cars[1];
  s.cars[0].p.set(-25, C.carHeight, -30);
  s.cars[2].p.set(20, C.carHeight, -40);
  car.p.set(1, C.carHeight, -9);
  s.ball.p.set(0, C.ballRestHeight, -15);
  s.cars[3].p.set(0, C.carHeight, -19);
  const controls = botInput(car, s);
  assert.equal(car.botState.intent, 'shadow');
  assert.ok(car.botState.target.z < s.ball.p.z);
  assert.equal(controls.boost, false);
});

test('an Expert with defensive cover can fake a challenge on an opponent touch without spending boost', () => {
  const s = world(),
    car = s.cars[1];
  car.p.set(0, C.carHeight, 2);
  s.ball.p.set(0, C.ballRestHeight, 12);
  s.cars[3].p.set(0, C.carHeight, 11);
  s.lastTouch = 3;
  s.lastTouchTime = 9.9;
  const controls = botInput(car, s);
  assert.equal(car.botState.intent, 'fake-challenge');
  assert.equal(controls.boost, false);
  assert.ok(car.botState.nextFake > 16);
});
