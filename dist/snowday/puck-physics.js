import {Vector3 as V, Quaternion as Q} from '../vendor/three.module.js';
import {C, clamp} from '../constants.js';
import {arenaPlanes, arenaCeiling, roundedSurface} from '../arena.js';

// Original, metre-scaled hockey tuning. A cylinder has a thin vertical extent
// and a wide radial extent: using a football's collision sphere here makes a
// puck float above the ice, miss low cars and bounce through goal crossbars.
export const PUCK = Object.freeze({
  radius: 1.2,
  halfThickness: 0.16,
  mass: 50,
  restitution: 0.52,
  iceFriction: 0.018,
  boardFriction: 0.12,
  airDrag: 0.012,
  angularDrag: 0.025,
});
const UP = new V(0, 1, 0),
  DOWN = new V(0, -1, 0),
  axis = new V(),
  normal = new V();
const cap = (v, max) => {
  if (v.lengthSq() > max * max) v.multiplyScalar(max / v.length());
};
export function configurePuck(ball) {
  Object.assign(ball, {
    shape: 'puck',
    radius: PUCK.radius,
    halfThickness: PUCK.halfThickness,
    mass: PUCK.mass,
    restitution: PUCK.restitution,
  });
  return ball;
}
export function puckSupport(ball, n) {
  axis.copy(UP).applyQuaternion(ball.q);
  const axial = Math.min(1, Math.abs(axis.dot(n))),
    radius = ball.radius ?? PUCK.radius,
    h = ball.halfThickness ?? PUCK.halfThickness;
  return radius * Math.sqrt(Math.max(0, 1 - axial * axial)) + h * axial;
}
export function puckSurfacePoint(ball, direction, out = new V()) {
  const local = direction.clone().applyQuaternion(ball.q.clone().invert()),
    radial = Math.hypot(local.x, local.z),
    r = ball.radius ?? PUCK.radius,
    h = ball.halfThickness ?? PUCK.halfThickness;
  out.set(
    radial > 1e-9 ? (local.x * r) / radial : 0,
    Math.abs(local.y) > 1e-9 ? Math.sign(local.y) * h : 0,
    radial > 1e-9 ? (local.z * r) / radial : 0
  );
  return out.applyQuaternion(ball.q);
}
export function puckInertia(ball) {
  const r = ball.radius ?? PUCK.radius,
    h = (ball.halfThickness ?? PUCK.halfThickness) * 2,
    m = ball.mass ?? PUCK.mass;
  return new V(
    (m * (3 * r * r + h * h)) / 12,
    (m * r * r) / 2,
    (m * (3 * r * r + h * h)) / 12
  );
}
export function puckInverseInertia(ball, worldVector, out = new V()) {
  const inv = ball.q.clone().invert(),
    i = puckInertia(ball);
  return out
    .copy(worldVector)
    .applyQuaternion(inv)
    .divide(i)
    .applyQuaternion(ball.q);
}
export function applyPuckImpulse(ball, impulse, point) {
  ball.v.addScaledVector(impulse, 1 / (ball.mass ?? PUCK.mass));
  ball.spin.add(puckInverseInertia(ball, point.clone().cross(impulse)));
}
function contact(ball, n, gap, dt, margin = C.ballMargin) {
  const depth = puckSupport(ball, n) + margin - gap;
  if (depth < 0) return null;
  ball.p.addScaledVector(n, depth + 1e-7);
  const point = puckSurfacePoint(ball, n.clone().negate()),
    velocity = ball.spin.clone().cross(point).add(ball.v),
    vn = velocity.dot(n),
    mass = ball.mass ?? PUCK.mass;
  const angular = point.clone().cross(n),
    denominator = 1 / mass + angular.dot(puckInverseInertia(ball, angular));
  const restitution =
      n.y > 0.8 && Math.abs(vn) < 0.45
        ? 0
        : (ball.restitution ?? PUCK.restitution),
    j = vn < 0 ? (-(1 + restitution) * vn) / denominator : 0;
  if (j) applyPuckImpulse(ball, n.clone().multiplyScalar(j), point);
  const current = ball.spin.clone().cross(point).add(ball.v),
    tangent = current.addScaledVector(n, -current.dot(n)),
    speed = tangent.length();
  if (speed > 1e-8) {
    tangent.divideScalar(speed);
    const angularT = point.clone().cross(tangent),
      effective = 1 / mass + angularT.dot(puckInverseInertia(ball, angularT));
    const load = Math.max(
        j,
        (ball.gravity ?? C.gravity) * mass * dt * Math.max(0, n.y)
      ),
      friction = n.y > 0.8 ? PUCK.iceFriction : PUCK.boardFriction;
    const change = Math.min(speed / effective, friction * load);
    applyPuckImpulse(ball, tangent.multiplyScalar(-change), point);
  }
  return {normal: n.clone(), impact: Math.max(0, -vn)};
}
function postContact(ball, a, b, dt) {
  const line = b.clone().sub(a),
    fraction = clamp(ball.p.clone().sub(a).dot(line) / line.lengthSq(), 0, 1),
    near = a.clone().addScaledVector(line, fraction),
    delta = ball.p.clone().sub(near),
    length = delta.length();
  if (length < 1e-8) return null;
  delta.divideScalar(length);
  return contact(ball, delta, length - 0.12, dt);
}
export function stepPuck(ball, dt = C.step) {
  if (!Number.isFinite(dt) || dt <= 0) return {contact: null, impact: 0};
  dt = Math.min(dt, 0.05);
  ball.v.multiplyScalar(Math.exp(-PUCK.airDrag * dt));
  ball.v.y -= (ball.gravity ?? C.gravity) * dt;
  ball.spin.multiplyScalar(Math.exp(-PUCK.angularDrag * dt));
  const spin = ball.spin.length();
  if (spin > 1e-8)
    ball.q
      .premultiply(
        new Q().setFromAxisAngle(
          ball.spin.clone().divideScalar(spin),
          spin * dt
        )
      )
      .normalize();
  ball.p.addScaledVector(ball.v, dt);
  let hit = null,
    impact = 0;
  const add = (value) => {
    if (value) {
      hit = value.normal;
      impact = Math.max(impact, value.impact);
    }
  };
  for (let iteration = 0; iteration < 3; iteration++) {
    const origin = ball.p.clone();
    for (const {n, d: raw, goal} of arenaPlanes(ball.p).sort(
      (a, b) => a.d - b.d
    )) {
      const gap =
          raw + n.x * (ball.p.x - origin.x) + n.z * (ball.p.z - origin.z),
        curve = roundedSurface(ball.p, n, gap, goal);
      add(contact(ball, curve?.normal || n, curve?.gap ?? gap, dt));
    }
    add(contact(ball, UP, ball.p.y, dt));
    add(contact(ball, DOWN, arenaCeiling(ball.p) - ball.p.y, dt));
    for (const sign of [-1, 1])
      if (
        Math.abs(ball.p.z - sign * C.halfLength) <
        (ball.radius ?? PUCK.radius) + 0.5
      ) {
        for (const x of [-C.goalWidth, C.goalWidth])
          add(
            postContact(
              ball,
              new V(x, 0, sign * C.halfLength),
              new V(x, C.goalHeight, sign * C.halfLength),
              dt
            )
          );
        add(
          postContact(
            ball,
            new V(-C.goalWidth, C.goalHeight, sign * C.halfLength),
            new V(C.goalWidth, C.goalHeight, sign * C.halfLength),
            dt
          )
        );
      }
  }
  if (hit?.y > 0.8) {
    ball.spin.x *= Math.exp(-1.8 * dt);
    ball.spin.z *= Math.exp(-1.8 * dt);
  }
  cap(ball.v, C.ballMaxSpeed);
  cap(ball.spin, C.ballMaxSpin);
  if (
    !Number.isFinite(
      ball.p.lengthSq() + ball.v.lengthSq() + ball.spin.lengthSq()
    )
  ) {
    ball.p.set(0, PUCK.halfThickness + C.ballMargin, 0);
    ball.v.set(0, 0, 0);
    ball.spin.set(0, 0, 0);
    ball.q.identity();
  }
  return {contact: hit, impact};
}

// SAT for the OBB's faces/edges and the cylinder's axial/radial normals. The
// radial tests include every box vertex and edge's closest point, avoiding the
// sphere approximation's false hits above a flat puck or beside its round rim.
export function puckBoxContact(car, ball, geometry) {
  const g = geometry || {},
    half = new V(
      g.halfWidth ?? C.hitboxHalfWidth,
      g.halfHeight ?? C.hitboxHalfHeight,
      g.halfLength ?? C.hitboxHalfLength
    ),
    axes = [new V(1, 0, 0), new V(0, 1, 0), new V(0, 0, 1)].map((v) =>
      v.applyQuaternion(car.q)
    );
  const center = car.p
      .clone()
      .addScaledVector(axes[1], g.offsetUp ?? C.hitboxOffsetUp)
      .addScaledVector(axes[2], g.offsetForward ?? C.hitboxOffsetForward),
    delta = ball.p.clone().sub(center),
    puckAxis = UP.clone().applyQuaternion(ball.q),
    tests = [...axes, puckAxis];
  for (const a of axes) tests.push(a.clone().cross(puckAxis));
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1]) {
        const vertex = center
          .clone()
          .addScaledVector(axes[0], x * half.x)
          .addScaledVector(axes[1], y * half.y)
          .addScaledVector(axes[2], z * half.z)
          .sub(ball.p);
        tests.push(vertex.addScaledVector(puckAxis, -vertex.dot(puckAxis)));
      }
  const nearest = delta.clone().applyQuaternion(car.q.clone().invert());
  nearest
    .set(
      clamp(nearest.x, -half.x, half.x),
      clamp(nearest.y, -half.y, half.y),
      clamp(nearest.z, -half.z, half.z)
    )
    .applyQuaternion(car.q)
    .sub(delta);
  tests.push(nearest.addScaledVector(puckAxis, -nearest.dot(puckAxis)));
  let depth = Infinity,
    best;
  for (const n of tests) {
    if (n.lengthSq() < 1e-10) continue;
    n.normalize();
    const box =
        Math.abs(n.dot(axes[0])) * half.x +
        Math.abs(n.dot(axes[1])) * half.y +
        Math.abs(n.dot(axes[2])) * half.z,
      overlap = box + puckSupport(ball, n) - Math.abs(delta.dot(n));
    if (overlap <= 0) return null;
    if (overlap < depth) {
      depth = overlap;
      best = n.clone().multiplyScalar(delta.dot(n) < 0 ? -1 : 1);
    }
  }
  if (!best) return null;
  const point = puckSurfacePoint(ball, best.clone().negate()).add(ball.p);
  return {normal: best, depth, point, carCenter: center};
}
