import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3 as V, Quaternion as Q} from '../dist/vendor/three.module.js';
import {C} from '../dist/constants.js';
import {
  configurePuck,
  stepPuck,
  puckSupport,
  puckBoxContact,
  applyPuckImpulse,
  PUCK,
} from '../dist/snowday/puck-physics.js';
import {BallPrediction} from '../dist/ball.js';
const up = new V(0, 1, 0);
const body = (position = new V(0, 3, 0), velocity = new V()) =>
  configurePuck({p: position, v: velocity, q: new Q(), spin: new V()});
const close = (a, b, e = 1e-6) =>
  assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

test('a hockey cylinder rests on its flat face and its edge at their actual oriented support heights', () => {
  for (const tipped of [false, true]) {
    const b = body();
    if (tipped) b.q.setFromAxisAngle(new V(0, 0, 1), Math.PI / 2);
    for (let i = 0; i < 1200; i++) {
      stepPuck(b, C.step);
      assert.ok(b.p.y >= puckSupport(b, up) + C.ballMargin - 1e-6);
    }
    close(
      b.p.y,
      (tipped ? PUCK.radius : PUCK.halfThickness) + C.ballMargin,
      1e-5
    );
    assert.ok(b.v.length() < 1e-6);
  }
});

test('a low puck glides across the ice without the spherical football resting offset', () => {
  const b = body(
    new V(0, PUCK.halfThickness + C.ballMargin, 0),
    new V(12, 0, 0)
  );
  for (let i = 0; i < 120; i++) stepPuck(b, C.step);
  assert.ok(b.p.x > 10 && b.p.x < 13);
  assert.ok(b.p.y < 0.25);
  assert.ok(b.v.x > 10);
});

test('puck support and box SAT reject a false airborne sphere hit and handle rotated car contact', () => {
  const car = {p: new V(0, C.carHeight, 0), q: new Q()},
    puck = body(new V(0, 1.3, 0));
  assert.equal(puckBoxContact(car, puck), null);
  puck.p.set(0.6, 0.3, 0.5);
  const flat = puckBoxContact(car, puck);
  assert.ok(
    flat && flat.depth > 0 && flat.normal.toArray().every(Number.isFinite)
  );
  car.q.setFromAxisAngle(new V(0, 0, 1), Math.PI / 2);
  const rolled = puckBoxContact(car, puck);
  assert.ok(rolled && rolled.point.toArray().every(Number.isFinite));
  puck.q.setFromAxisAngle(new V(0, 0, 1), Math.PI / 2);
  close(puckSupport(puck, up), PUCK.radius);
  close(puckSupport(puck, new V(1, 0, 0)), PUCK.halfThickness);
});

test('an off-centre puck impulse rotates the real cylinder and board contacts remain finite', () => {
  const b = body(new V(C.halfWidth - 2, 5, 0), new V(30, 0, 0));
  applyPuckImpulse(b, new V(0, 0, 50), new V(0.7, 0, 0));
  close(b.v.z, 1);
  assert.ok(Math.abs(b.spin.y) > 0);
  let bounced = false;
  for (let i = 0; i < 120; i++) {
    stepPuck(b, C.step);
    bounced ||= b.v.x < 0;
    assert.ok(
      Number.isFinite(b.p.lengthSq() + b.v.lengthSq() + b.spin.lengthSq())
    );
    assert.ok(b.v.length() <= C.ballMaxSpeed + 1e-7);
  }
  assert.equal(bounced, true);
  assert.ok(b.p.x < C.halfWidth);
});

test('the cached hockey trajectory copies shape, mass and orientation and agrees with direct physics', () => {
  const b = body(new V(36, 3, 2), new V(17, 1, 5));
  b.q.setFromAxisAngle(new V(0, 0, 1), 0.23);
  b.spin.set(0.1, 0.4, 0.2);
  const predicted = new BallPrediction();
  predicted.update(b, 0);
  const direct = body(b.p.clone(), b.v.clone());
  direct.q.copy(b.q);
  direct.spin.copy(b.spin);
  for (let i = 0; i < 120; i++) stepPuck(direct, C.step);
  assert.ok(predicted.at(1, 0).p.distanceTo(direct.p) < 1e-6);
  assert.equal(predicted.body.shape, 'puck');
  assert.equal(predicted.body.mass, PUCK.mass);
});
