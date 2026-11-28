import {Vector3} from '../vendor/three.module.js';
import {C, clamp, clampToPitch} from '../constants.js';
import {carHitbox} from '../hitboxes.js';

export const BALL_ACTIONS = Object.freeze([
  {
    id: 'possession',
    name: 'Take possession',
    detail: 'Place the ball ahead of your car.',
  },
  {
    id: 'dribble',
    name: 'Start a dribble',
    detail: 'Balance a moving ball on the hood.',
  },
  {
    id: 'pass',
    name: 'Pass to me',
    detail: 'Receive a ground pass from ahead.',
  },
  {
    id: 'launch',
    name: 'Launch ball',
    detail: 'Send the ball upward for an aerial.',
  },
  {
    id: 'defend',
    name: 'Defend a shot',
    detail: 'Send a shot at the nearest goal.',
  },
  {
    id: 'freeze',
    name: 'Stop ball',
    detail: 'Stop its linear and spinning motion.',
  },
]);
export function canPractice(sim) {
  return (
    !!sim &&
    sim.options?.mode === 'free' &&
    !sim.options.dedicated &&
    !sim.options.arcade &&
    !sim.options.replay &&
    !sim.networkOwned &&
    sim.cars?.length === 1 &&
    !sim.cars[0].networkRole
  );
}

// These are local training actions, never messages accepted by the authority.
export function applyBallControl(sim, action) {
  if (!canPractice(sim)) return false;
  if (action === 'pop') action = 'launch';
  if (!BALL_ACTIONS.some((item) => item.id === action)) return false;
  const car = sim.cars[0],
    ball = sim.ball,
    radius = ball.radius ?? C.ballRadius,
    hitbox = carHitbox(car);
  const direction = new Vector3(0, 0, 1).applyQuaternion(car.q);
  direction.y = 0;
  if (direction.lengthSq() < 0.01) direction.set(0, 0, 1);
  direction.normalize();
  const initial = ball.p.clone();
  sim.phase = 'playing';
  sim.phaseTime = 0;
  sim.events.length = 0;
  ball.spin.set(0, 0, 0);
  ball.q.identity();
  if (action === 'possession') {
    ball.p
      .copy(car.p)
      .addScaledVector(
        direction,
        hitbox.offsetForward + hitbox.halfLength + radius + 0.6
      );
    ball.p.y = radius + C.ballMargin;
    ball.v.copy(car.v);
    ball.v.y = 0;
  } else if (action === 'dribble') {
    const lift = new Vector3(0, 1, 0).applyQuaternion(car.q);
    ball.p
      .copy(car.p)
      .addScaledVector(direction, 0.35)
      .addScaledVector(
        lift,
        hitbox.offsetUp + hitbox.halfHeight + radius + 0.04
      );
    ball.v.copy(car.v);
  } else if (action === 'pass') {
    ball.p.copy(car.p).addScaledVector(direction, 16);
    ball.p.y = radius + C.ballMargin;
    clampToPitch(ball.p, radius + 1);
    const to = car.p.clone().sub(ball.p);
    to.y = 0;
    ball.v.copy(to.normalize().multiplyScalar(12));
  } else if (action === 'launch') {
    ball.p.copy(car.p).addScaledVector(direction, 10);
    ball.p.y = radius + C.ballMargin;
    ball.v.copy(direction).multiplyScalar(3);
    ball.v.y = 13;
  } else if (action === 'defend') {
    const sign = car.p.z > 0 ? 1 : -1;
    ball.p.set(clamp(car.p.x, -12, 12), 2.6, sign * (C.halfLength - 25));
    const target = new Vector3(
      clamp(car.p.x, -C.goalWidth + radius + 1, C.goalWidth - radius - 1),
      2.1,
      sign * (C.goalScorePlane + radius)
    );
    const flight = Math.max(0.5, Math.abs(target.z - ball.p.z) / 22);
    ball.v.copy(target.sub(ball.p).divideScalar(flight));
    ball.v.y += 0.5 * (ball.gravity ?? C.gravity) * flight;
  } else if (action === 'freeze') {
    ball.p.copy(initial);
    ball.v.set(0, 0, 0);
  }
  if (action !== 'freeze') {
    clampToPitch(ball.p, radius + 0.4);
    ball.p.y = clamp(ball.p.y, radius + C.ballMargin, C.height - radius - 0.1);
    sim.lastTouch = -1;
    sim.lastTouchTime = -99;
    sim.touchHistory = [];
    car.hitCooldown = car.extraHitCooldown = 0;
  }
  sim.prediction?.invalidate();
  return true;
}
