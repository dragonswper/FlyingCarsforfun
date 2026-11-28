import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3 as V, Quaternion as Q} from '../dist/vendor/three.module.js';
import {
  Simulation,
  makeCar,
  stepCar,
  collideCarBall,
  collideCars,
  C,
  wheelBallContacts,
} from '../dist/physics.js';
import {carSupport, collideArena} from '../dist/arena.js';
import {
  HITBOX_FAMILIES,
  HITBOX_IDS,
  hitboxGeometry,
  normalizeHitboxFamily,
} from '../dist/hitboxes.js';
import {makeState, GuestReplica} from '../dist/network-state.js';
import {
  encodeSnapshotWorld,
  snapshotForPeer,
  decodeSnapshot,
} from '../dist/snapshot-wire.js';
const UP = new V(0, 1, 0),
  near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const ball = (p, v = [0, 0, 0]) => ({
  p: new V(...p),
  v: new V(...v),
  q: new Q(),
  spin: new V(),
  radius: C.ballRadius,
});

test('six published collider families use metre dimensions and safe, canonical indices', () => {
  assert.equal(HITBOX_IDS.length, 6);
  near(HITBOX_FAMILIES.octane.length, 1.1801);
  near(HITBOX_FAMILIES.dominus.width, 0.8328);
  near(HITBOX_FAMILIES.merc.height, 0.4166);
  near(HITBOX_FAMILIES.breakout.offsetForward, 0.125);
  for (const [index, id] of HITBOX_IDS.entries()) {
    assert.equal(hitboxGeometry(index).id, id);
    assert.equal(makeCar(0, 0, false, id).hitbox, index);
    assert.ok(Object.isFrozen(HITBOX_FAMILIES[id]));
  }
  for (const invalid of [
    '__proto__',
    'constructor',
    'wrong',
    -1,
    6,
    Infinity,
    null,
  ])
    assert.equal(normalizeHitboxFamily(invalid), 'octane');
});
test('the family box and offset determine nose contacts and rotated arena support', () => {
  const probe = (id) => {
    const c = makeCar(0, 0, false, id);
    c.p.y = 5;
    c.grounded = false;
    return collideCarBall(c, ball([0, 5.2, C.ballRadius + 0.755], [0, 0, -2]));
  };
  assert.equal(probe('octane'), false);
  assert.equal(probe('breakout'), true);
  for (const family of HITBOX_IDS) {
    const c = makeCar(0, 0, false, family),
      g = carHitbox(c);
    c.q.setFromAxisAngle(new V(0, 0, 1), Math.PI / 2);
    near(carSupport(c, UP), g.halfWidth);
    c.p.y = C.height;
    collideArena(c, C.carHeight, 0, true);
    near(c.p.y, C.height - carSupport(c, new V(0, -1, 0)));
  }
  function carHitbox(car) {
    return hitboxGeometry(car.hitbox);
  }
});
test('mixed-family car contacts use both colliders rather than one shared extent', () => {
  const a = makeCar(0, 0),
    b = makeCar(1, 0, false, 'merc');
  b.p.x = 0.82;
  const before = a.p.clone();
  collideCars(a, b);
  assert.equal(a.p.distanceTo(before), 0);
  b.hitbox = 0;
  collideCars(a, b);
  near(b.p.x - a.p.x, 0.842);
});
test('Simulation uses individual authenticated player families and preserves them at kickoff', () => {
  const s = new Simulation({
    mode: 'custom',
    players: [
      {id: 0, team: 0, hitboxFamily: 'merc'},
      {id: 1, team: 1, hitboxFamily: 'plank'},
    ],
  });
  assert.equal(s.cars[0].hitbox, HITBOX_FAMILIES.merc.index);
  assert.equal(s.cars[1].hitbox, HITBOX_FAMILIES.plank.index);
  s.kickoff();
  assert.equal(s.cars[0].hitbox, HITBOX_FAMILIES.merc.index);
});
test('three wheel contacts grant one reset per contact episode and restore a spent dodge', () => {
  const c = makeCar(0, 0);
  Object.assign(c, {
    grounded: false,
    canDouble: false,
    hasJumped: true,
    jumpEndTime: 2,
  });
  c.p.set(0, 5.9, 0);
  const b = ball([0.2, 5, 0]);
  assert.equal(wheelBallContacts(c, b), 3);
  collideCarBall(c, b);
  assert.equal(c.flipResets, 1);
  assert.equal(c.canDouble, true);
  assert.equal(c.hasJumped, false);
  for (let i = 0; i < 4; i++) collideCarBall(c, b);
  assert.equal(c.flipResets, 1);
  b.p.x = 8;
  collideCarBall(c, b);
  assert.equal(c.resetLatched, false);
  b.p.x = 0.2;
  collideCarBall(c, b);
  assert.equal(c.flipResets, 2);
  for (let i = 0; i < 200; i++) stepCar(c, {}, C.step, false, 0);
  assert.equal(c.canDouble, true);
  stepCar(c, {jump: true, pitch: 1}, C.step, false, 0);
  assert.equal(c.canDouble, false);
  assert.equal(c.flipActive, true);
  assert.ok(c.v.z > 4.9);
});
test('two wheels, roof contact, grounded contact and demolished cars cannot grant resets', () => {
  for (const kind of ['two', 'roof', 'ground', 'demo']) {
    const c = makeCar(0, 0);
    c.grounded = false;
    c.p.set(0, kind === 'two' ? 6.04 : 5.9, 0);
    const b = ball([0, 5, 0]);
    if (kind === 'roof') c.q.setFromAxisAngle(new V(0, 0, 1), Math.PI);
    if (kind === 'ground') c.grounded = true;
    if (kind === 'demo') c.demoTime = 1;
    collideCarBall(c, b);
    assert.equal(c.flipResets, 0, kind);
    assert.equal(c.canDouble, false, kind);
  }
});
test('a near-floor late dodge completes a wavedash without penetration or losing horizontal momentum', () => {
  const c = makeCar(0, 0);
  Object.assign(c, {
    grounded: false,
    canDouble: true,
    hasJumped: true,
    airTime: 0.6,
  });
  c.p.y = 0.175;
  c.v.y = -0.8;
  c.q.setFromAxisAngle(new V(1, 0, 0), -0.2);
  stepCar(c, {jump: true, pitch: 1}, C.step);
  assert.equal(c.waveDashes, 1);
  assert.equal(c.grounded, true);
  assert.ok(c.v.z >= 4.99);
  assert.ok(c.p.y >= carSupport(c, UP) - 1e-7);
  assert.equal(c.flipActive, false);
  for (let i = 0; i < 10; i++) stepCar(c, {}, C.step);
  assert.equal(c.waveDashes, 1);
});
test('a cancelled backflip accepts air roll during the existing flip timer for half-flip recovery', () => {
  const c = makeCar(0, 0);
  Object.assign(c, {grounded: false, canDouble: true, hasJumped: true});
  c.p.y = 12;
  stepCar(c, {jump: true, pitch: -1}, C.step);
  for (let i = 0; i < 20; i++) stepCar(c, {}, C.step);
  const before = c.q.clone();
  for (let i = 0; i < 20; i++) stepCar(c, {pitch: 1, roll: 1}, C.step);
  assert.equal(c.flipAxis.x, 0);
  assert.ok(Math.abs(c.omega.x) < 0.01);
  assert.ok(c.omega.z < -1);
  assert.ok(c.flipTime > 0);
  assert.ok(before.angleTo(c.q) > 0.3);
});
test('angular car motion transfers into a flick through the actual offset contact lever', () => {
  const hit = (omega) => {
    const c = makeCar(0, 0);
    c.p.set(0, 5, 0);
    c.grounded = false;
    c.v.z = 10;
    c.omega.x = omega;
    const b = ball([0, 5.7, 1.1]);
    assert.equal(collideCarBall(c, b), true);
    return b.v.y;
  };
  assert.ok(hit(-5) > hit(0));
});
test('binary v2 preserves hitbox/mechanic states and replica initializes the same car geometry', () => {
  const s = new Simulation({
    mode: 'custom',
    players: [
      {id: 0, team: 0, hitboxFamily: 'merc'},
      {id: 1, team: 1, hitboxFamily: 'dominus'},
    ],
  });
  s.phase = 'playing';
  s.cars[1].flipResets = 3;
  s.cars[1].waveDashes = 4;
  s.cars[1].wheelBallContacts = 3;
  s.cars[1].resetLatched = true;
  const state = makeState(s, 2, 0, 'precision'),
    encoded = encodeSnapshotWorld(state);
  assert.equal(encoded[4], 2);
  const decoded = decodeSnapshot(
    snapshotForPeer(encoded, {n: 2, ack: 0, w: 1})
  );
  const guest = new GuestReplica(s, 1);
  assert.equal(guest.receive(decoded, 0), true);
  assert.equal(guest.predicted.hitbox, HITBOX_FAMILIES.dominus.index);
  assert.equal(guest.predicted.flipResets, 3);
  assert.equal(guest.predicted.waveDashes, 4);
  assert.equal(guest.predicted.resetLatched, true);
});
test('Snow Day and standard 3v3 create six cars, while the puck rests at its actual thickness', () => {
  for (const mode of ['standard', 'snowday']) {
    const s = new Simulation({mode});
    assert.equal(s.cars.length, 6);
    assert.deepEqual(
      s.cars.map((c) => c.team),
      [0, 0, 0, 1, 1, 1]
    );
    if (mode === 'snowday') {
      assert.equal(s.ball.shape, 'puck');
      near(s.ball.p.y, 0.179);
      near(s.ball.radius, 1.2);
      assert.equal(s.options.arena, 'glacier');
    }
  }
});
test('low puck car contact works and a car above its thin face cannot hit an imaginary sphere', () => {
  const s = new Simulation({mode: 'snowday'}),
    c = s.cars[0];
  c.q.identity();
  c.p.set(0, C.carHeight, 0);
  c.v.set(0, 0, 10);
  s.ball.p.set(0, 0.179, 1.9);
  assert.equal(collideCarBall(c, s.ball), true);
  assert.ok(s.ball.v.z > 3);
  c.p.set(0, 2, 0);
  s.ball.p.set(0, 0.179, 0);
  s.ball.v.set(0, 0, 0);
  assert.equal(collideCarBall(c, s.ball), false);
});
test('Snow Day goals use the puck support and a low flat puck fits below a crossbar', () => {
  const s = new Simulation({mode: 'snowday', players: [{id: 0, team: 0}]});
  s.phase = 'playing';
  s.ball.p.set(0, C.goalHeight - 0.3, C.goalScorePlane + 1.201);
  s.ball.v.set(0, 0, 0);
  s.step({}, C.step);
  assert.deepEqual(s.score, [1, 0]);
  const before = new Simulation({mode: 'snowday', players: [{id: 0, team: 0}]});
  before.phase = 'playing';
  before.ball.p.set(0, 0.179, C.goalScorePlane + 1.19);
  before.step({}, C.step);
  assert.deepEqual(before.score, [0, 0]);
});

test('distant contact pairs clear reset episodes and broad-phase bounds retain rotated family nose contacts', () => {
  for (const family of HITBOX_IDS) {
    const c = makeCar(0, 0, false, family),
      g = hitboxGeometry(family);
    c.p.set(0, 5, 0);
    c.grounded = false;
    c.resetLatched = true;
    c.wheelBallContacts = 4;
    assert.equal(collideCarBall(c, ball([20, 5, 0])), false);
    assert.equal(c.resetLatched, false);
    assert.equal(c.wheelBallContacts, 0);
    for (const angle of [0, 0.7, 1.9, 3.1]) {
      c.p.set(0, 5, 0);
      c.v.set(0, 0, 0);
      c.q.setFromAxisAngle(new V(1, 1, 0).normalize(), angle);
      const normal = new V(0, 0, 1).applyQuaternion(c.q),
        point = new V(
          0,
          g.offsetUp,
          g.offsetForward + g.halfLength + C.ballRadius * 0.9
        )
          .applyQuaternion(c.q)
          .add(c.p),
        b = ball(point.toArray(), normal.clone().multiplyScalar(-3).toArray());
      assert.equal(collideCarBall(c, b), true, family + ' rotated contact');
    }
  }
});
