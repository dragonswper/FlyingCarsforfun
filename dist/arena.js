import {Vector3 as V, Quaternion as Q} from './vendor/three.module.js';
import {C, clamp, CORNER_PLANES} from './constants.js';
import {carHitbox, HITBOX_FAMILIES} from './hitboxes.js';
const UP = new V(0, 1, 0),
  FWD = new V(0, 0, 1),
  RIGHT = new V(1, 0, 0);
// Support queries return a number; their basis vectors never escape. Reuse
// them and rotate once per distinct orientation, including mid-solve turns.
const supportRight = new V(),
  supportUp = new V(),
  supportForward = new V(),
  supportRotation = new Q(NaN, NaN, NaN, NaN);
export function arenaPlanes(p, sealed = false) {
  const planes = [
      {n: new V(-Math.sign(p.x || 1), 0, 0), d: C.halfWidth - Math.abs(p.x)},
    ],
    opening =
      !sealed && Math.abs(p.x) < C.goalWidth + 0.2 && p.y < C.goalHeight + 0.2;
  if (!opening)
    planes.push({
      n: new V(0, 0, -Math.sign(p.z || 1)),
      d: C.halfLength - Math.abs(p.z),
    });
  else if (Math.abs(p.z) > C.halfLength) {
    planes.push(
      {
        n: new V(-Math.sign(p.x || 1), 0, 0),
        d: C.goalWidth - Math.abs(p.x),
        goal: true,
      },
      {
        n: new V(0, 0, -Math.sign(p.z)),
        d: C.halfLength + C.goalDepth - Math.abs(p.z),
        goal: true,
      }
    );
  }
  if (Math.abs(p.x) > C.cornerX && Math.abs(p.z) > C.cornerZ)
    for (const plane of CORNER_PLANES) {
      const d =
        plane.nx * Math.abs(p.x) + plane.nz * Math.abs(p.z) - plane.boundary;
      if (d < C.ramp + 2)
        planes.push({
          n: new V(plane.nx * Math.sign(p.x), 0, plane.nz * Math.sign(p.z)),
          d,
        });
    }
  return planes;
}
export function arenaCeiling(p, sealed = false) {
  return !sealed &&
    Math.abs(p.z) > C.halfLength + 0.15 &&
    Math.abs(p.x) < C.goalWidth + 0.2
    ? C.goalHeight
    : C.height;
}
// Signed curved contact for lower and upper quarter-pipes. Goal interiors use
// a smaller radius; the authoritative simulation and camera share this shape.
export function roundedSurface(p, n, d, goal = false, sealed = false) {
  const lower = goal ? C.goalRamp : C.ramp,
    upper = goal ? C.goalRamp : C.ceilingRamp,
    ceiling = arenaCeiling(p, sealed);
  let horizontal, vertical, sign, radius;
  if (
    d < lower &&
    p.y < lower &&
    (goal || Math.abs(p.z) < C.halfLength + 0.1)
  ) {
    radius = lower;
    horizontal = radius - d;
    vertical = radius - p.y;
    sign = 1;
  } else if (d < upper && p.y > ceiling - upper) {
    radius = upper;
    horizontal = radius - d;
    vertical = p.y - (ceiling - radius);
    sign = -1;
  } else return null;
  const length = Math.hypot(horizontal, vertical);
  if (length < 1e-8) return null;
  return {
    normal: n
      .clone()
      .multiplyScalar(horizontal / length)
      .addScaledVector(UP, (sign * vertical) / length),
    gap: radius - length,
    upper: sign < 0,
  };
}
export function carSupport(car, normal) {
  if (!supportRotation.equals(car.q)) {
    supportRotation.copy(car.q);
    supportRight.copy(RIGHT).applyQuaternion(car.q);
    supportUp.copy(UP).applyQuaternion(car.q);
    supportForward.copy(FWD).applyQuaternion(car.q);
  }
  const box = carHitbox(car);
  return Math.max(
    C.carHeight,
    Math.abs(normal.dot(supportRight)) * box.halfWidth +
      Math.abs(normal.dot(supportUp)) * box.halfHeight +
      Math.abs(normal.dot(supportForward)) * box.halfLength -
      normal.dot(supportUp) * box.offsetUp -
      normal.dot(supportForward) * box.offsetForward
  );
}
function bounce(body, n, restitution) {
  const vn = body.v.dot(n);
  if (vn < 0) body.v.addScaledVector(n, -(1 + restitution) * vn);
  return Math.max(0, -vn);
}
function capsule(body, a, b, radius, restitution, car) {
  const segment = b.clone().sub(a),
    t = clamp(body.p.clone().sub(a).dot(segment) / segment.lengthSq(), 0, 1),
    near = a.clone().addScaledVector(segment, t),
    delta = body.p.clone().sub(near),
    length = delta.length();
  if (length < 1e-7) return;
  delta.divideScalar(length);
  const support = car ? carSupport(body, delta) + 0.12 : radius;
  if (length < support) {
    body.p.addScaledVector(delta, support - length + 0.001);
    bounce(body, delta, restitution);
  }
}
// Cars need persistent, orientation-aware contacts. A tiny separation after a
// solve must not alternate between driving and aerial controls on every tick.
const CAR_CONTACT_SKIN = 0.015;
// Conservative orientation-independent support bound, including the larger
// retained-contact skin. Far surfaces cannot constrain the chassis or curves.
const MAX_CAR_SUPPORT =
    Math.max(
      ...Object.values(HITBOX_FAMILIES).map(
        (box) =>
          box.halfWidth +
          box.halfHeight +
          box.halfLength +
          box.offsetUp +
          box.offsetForward
      )
    ) + 0.06,
  FAR_CAR_PLANE = Math.max(C.ramp, C.ceilingRamp, C.goalRamp, MAX_CAR_SUPPORT);
function collideCarArena(body) {
  let contacts = [],
    impact = 0;
  const up = UP.clone().applyQuaternion(body.q),
    unit = Math.abs(body.q.lengthSq() - 1) < 1e-6,
    farPlane = unit ? FAR_CAR_PLANE : Infinity,
    maxSupport = unit ? MAX_CAR_SUPPORT : Infinity;
  const constrain = (normal, gap) => {
    const retained =
        body.grounded && body.noContact === 0 && up.dot(normal) > 0.55,
      skin = retained ? 0.06 : CAR_CONTACT_SKIN;
    if (gap > skin) return;
    if (gap < 0 || retained) {
      body.p.addScaledVector(normal, -gap);
      impact = Math.max(impact, bounce(body, normal, 0));
    }
    contacts.push({normal, gap});
  };
  for (let iteration = 0; iteration < 3; iteration++) {
    contacts = [];
    const origin = body.p.clone();
    for (const {n, d: initialDistance, goal} of arenaPlanes(
      body.p,
      body.hoops === true
    ).sort((a, b) => a.d - b.d)) {
      const d =
        initialDistance +
        n.x * (body.p.x - origin.x) +
        n.z * (body.p.z - origin.z);
      if (d > farPlane) continue;
      const rounded = roundedSurface(body.p, n, d, goal, body.hoops === true);
      if (rounded) {
        if (
          rounded.upper &&
          body.grounded &&
          body.noContact === 0 &&
          !body.flipActive &&
          up.dot(rounded.normal) > 0.55 &&
          Math.abs(rounded.gap - carSupport(body, rounded.normal)) < 0.25
        ) {
          // Parallel-transport rolling wheels around a concave transition. Merely
          // clipping the bumper against the flat roof killed upward speed before
          // the chassis could complete the wall-to-roof turn.
          const turn = new Q().setFromUnitVectors(up, rounded.normal);
          body.q.premultiply(turn).normalize();
          body.v.applyQuaternion(turn);
          up.copy(rounded.normal);
        }
        constrain(
          rounded.normal,
          rounded.gap - carSupport(body, rounded.normal)
        );
      } else constrain(n, d - carSupport(body, n));
    }
    if (body.p.y <= maxSupport)
      constrain(UP.clone(), body.p.y - carSupport(body, UP));
    const ceiling = arenaCeiling(body.p, body.hoops === true);
    if (ceiling - body.p.y <= maxSupport) {
      const down = new V(0, -1, 0);
      constrain(down, ceiling - body.p.y - carSupport(body, down));
    }
    const post = (a, b) => {
      const segment = b.clone().sub(a),
        t = clamp(
          body.p.clone().sub(a).dot(segment) / segment.lengthSq(),
          0,
          1
        ),
        delta = body.p.clone().sub(a.addScaledVector(segment, t)),
        length = delta.length();
      if (length > 1e-7) {
        delta.divideScalar(length);
        constrain(delta, length - carSupport(body, delta) - 0.12);
      }
    };
    for (const sign of [-1, 1])
      if (!body.hoops && Math.abs(body.p.z - sign * C.halfLength) < 1.2) {
        for (const x of [-C.goalWidth, C.goalWidth])
          post(
            new V(x, 0, sign * C.halfLength),
            new V(x, C.goalHeight, sign * C.halfLength)
          );
        post(
          new V(-C.goalWidth, C.goalHeight, sign * C.halfLength),
          new V(C.goalWidth, C.goalHeight, sign * C.halfLength)
        );
      }
  }
  const score = (normal) =>
    up.dot(normal) + (body.grounded ? 0.08 * body.normal.dot(normal) : 0);
  let contact = null,
    best = -Infinity;
  for (const {normal} of contacts) {
    const value = score(normal);
    if (value > best) {
      best = value;
      contact = normal;
    }
  }
  return {contact, contacts, impact};
}
export function collideArena(
  body,
  radius,
  restitution = C.ballRestitution,
  car = false
) {
  if (car) return collideCarArena(body);
  let contact = null,
    impact = 0;
  const origin = body.p.clone();
  for (const {n, d: initialDistance, goal} of arenaPlanes(
    body.p,
    body.hoops === true
  ).sort((a, b) => a.d - b.d)) {
    const d =
        initialDistance +
        n.x * (body.p.x - origin.x) +
        n.z * (body.p.z - origin.z),
      rounded = roundedSurface(body.p, n, d, goal, body.hoops === true);
    if (rounded) {
      if (rounded.gap < radius) {
        body.p.addScaledVector(rounded.normal, radius - rounded.gap);
        impact = Math.max(impact, bounce(body, rounded.normal, restitution));
        contact = rounded.normal;
      }
    } else {
      const support = car ? carSupport(body, n) : radius;
      if (d < support) {
        body.p.addScaledVector(n, support - d);
        impact = Math.max(impact, bounce(body, n, restitution));
        contact = n;
      }
    }
  }
  const floor = car ? carSupport(body, UP) : radius;
  if (body.p.y < floor) {
    body.p.y = floor;
    impact = Math.max(impact, bounce(body, UP, restitution));
    contact = UP.clone();
    if (!car && Math.abs(body.v.y) < 0.38) body.v.y = 0;
  }
  const ceiling = arenaCeiling(body.p, body.hoops === true),
    down = new V(0, -1, 0),
    top = car ? carSupport(body, down) : radius;
  if (body.p.y > ceiling - top) {
    body.p.y = ceiling - top;
    impact = Math.max(impact, bounce(body, down, restitution));
    contact = down;
  }
  for (const sign of [-1, 1])
    if (
      !body.hoops &&
      Math.abs(body.p.z - sign * C.halfLength) < (car ? 1.2 : radius + 0.45)
    ) {
      for (const x of [-C.goalWidth, C.goalWidth])
        capsule(
          body,
          new V(x, 0, sign * C.halfLength),
          new V(x, C.goalHeight, sign * C.halfLength),
          radius + 0.12,
          restitution,
          car
        );
      capsule(
        body,
        new V(-C.goalWidth, C.goalHeight, sign * C.halfLength),
        new V(C.goalWidth, C.goalHeight, sign * C.halfLength),
        radius + 0.12,
        restitution,
        car
      );
    }
  return {contact, impact};
}
