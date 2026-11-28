import {HOOPS} from './hoops-physics.js';
/* Original browser bot controller, informed by Beast's utility/aim-cone approach.
   Every level sends ordinary controls through the same vehicle physics. */
import {Vector3 as V} from './vendor/three.module.js';
import {C, clamp, clampToPitch} from './constants.js';
export const BOT_LEVELS = Object.freeze({
  rookie: {
    name: 'Rookie',
    reaction: 0.28,
    think: 0.2,
    horizon: 1.2,
    error: 0.8,
    maxHeight: 2.1,
    steer: 2.1,
    boost: 45,
    dodge: false,
    description: 'Slower reactions and simple ground shots.',
  },
  pro: {
    name: 'Pro',
    reaction: 0.14,
    think: 0.1,
    horizon: 2,
    error: 0.25,
    maxHeight: 3,
    steer: 2.8,
    boost: 25,
    dodge: false,
    description:
      'Predicts ground shots, covers the back post and manages boost.',
  },
  allstar: {
    name: 'All-Star',
    reaction: 0.08,
    think: 1 / 15,
    horizon: 2.6,
    error: 0.08,
    maxHeight: 7,
    steer: 3.3,
    boost: 18,
    dodge: true,
    description:
      'Coordinates kickoffs, rotates with teammates and places shots.',
  },
  expert: {
    name: 'Expert',
    reaction: 0.04,
    think: 0.05,
    horizon: 3,
    error: 0.02,
    maxHeight: 10,
    steer: 3.7,
    boost: 12,
    dodge: true,
    description:
      'Fast interception, open-goal aiming, controlled aerials and recovery.',
  },
});
export const BOT_STYLES = Object.freeze({
  balanced: 'BALANCED ROTATION',
  attacker: 'PRESSING ATTACKER',
  keeper: 'DEFENSIVE KEEPER',
});
const up = new V(0, 1, 0),
  fwd = new V(0, 0, 1),
  right = new V(1, 0, 0);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export function arrivalTime(car, target) {
  const delta = new V(target.x - car.p.x, 0, target.z - car.p.z),
    dist = delta.length(),
    forward = fwd.clone().applyQuaternion(car.q).setY(0).normalize(),
    angle = dist > 0 ? Math.acos(clamp(forward.dot(delta) / dist, -1, 1)) : 0,
    speed = Math.max(0, car.v.dot(forward)),
    accel = car.boost > 10 ? 21 : 14;
  const cruise = Math.max(
      0,
      (dist - (C.maxSpeed * C.maxSpeed - speed * speed) / (2 * accel)) /
        C.maxSpeed
    ),
    accelerate =
      (Math.sqrt(
        speed * speed +
          2 *
            accel *
            Math.min(
              dist,
              Math.max(
                0,
                (C.maxSpeed * C.maxSpeed - speed * speed) / (2 * accel)
              )
            )
      ) -
        speed) /
      accel;
  return Math.max(0, accelerate + cruise) + angle * 0.24;
}
// Kickoff assignments include human teammates: the closest car goes, with
// left-goes as the deterministic tie breaker in the team's driving direction.
export function kickoffTaker(sim, team) {
  const dir = team ? -1 : 1;
  let best = null,
    eta = Infinity;
  for (const car of sim.cars) {
    if (car.team !== team || car.demoTime > 0) continue;
    const time = arrivalTime(car, sim.ball.p);
    if (
      time < eta - 0.1 ||
      (Math.abs(time - eta) <= 0.1 && (!best || car.p.x * dir < best.p.x * dir))
    ) {
      best = car;
      eta = time;
    }
  }
  return best?.id;
}
function kickoffActive(sim) {
  return (
    sim.goAt !== undefined &&
    !sim.clockStarted &&
    sim.elapsed - sim.goAt < 5 &&
    sim.ball.p.lengthSq() < 4 &&
    sim.ball.v.lengthSq() < 4
  );
}
function roleFor(car, sim) {
  if (kickoffActive(sim))
    return kickoffTaker(sim, car.team) === car.id ? 'attack' : 'support';
  const personality = car.botStyle || sim.options.botStyle;
  if (
    personality === 'keeper' &&
    sim.ball.p.z * (car.team ? -1 : 1) > -10 &&
    !sim.prediction.goalThreat(car.team, sim.elapsed)
  )
    return 'support';
  sim.botRoles ??= [null, null];
  let role = sim.botRoles[car.team];
  if (
    !role ||
    sim.elapsed >= role.until ||
    !sim.cars.some((c) => c.id === role.striker && c.demoTime === 0)
  ) {
    let best = null,
      eta = Infinity,
      currentETA = Infinity;
    for (const teammate of sim.cars) {
      if (teammate.team !== car.team || teammate.demoTime > 0) continue;
      const time =
        arrivalTime(teammate, sim.ball.p) +
        (!teammate.grounded && teammate.airTime > 1.8 ? 0.8 : 0) +
        (up.clone().applyQuaternion(teammate.q).y < -0.5 && teammate.p.y < 1.5
          ? 1.2
          : 0);
      if (teammate.id === role?.striker) currentETA = time;
      if (time < eta) {
        eta = time;
        best = teammate;
      }
    }
    // A small hysteresis margin prevents teammates repeatedly swapping jobs.
    const striker =
      role && Number.isFinite(currentETA) && currentETA <= eta + 0.18
        ? role.striker
        : best?.id;
    role = sim.botRoles[car.team] = {striker, until: sim.elapsed + 0.2};
  }
  return role.striker === car.id ? 'attack' : 'support';
}

// A team keeps one challenger and one deepest defender, including human cars.
// The remaining player can support a pass without abandoning the last-man job.
export function teamAssignments(sim, team) {
  const members = sim.cars.filter(
    (c) => c.team === team && c.demoTime === 0 && !c.disconnected
  );
  if (!members.length) return {striker: null, last: null};
  roleFor(members[0], sim);
  const striker = sim.botRoles?.[team]?.striker ?? kickoffTaker(sim, team),
    dir = team ? -1 : 1;
  const defenders = members
    .filter((c) => c.id !== striker)
    .sort((a, b) => a.p.z * dir - b.p.z * dir || a.id - b.id);
  return {striker, last: defenders[0]?.id ?? striker};
}

export function choosePassTarget(car, sim, hit, out = new V()) {
  const dir = car.team ? -1 : 1;
  if (hit.z * dir < 0 || Math.abs(hit.z) > C.halfLength - 11) return null;
  const opponents = sim.cars.filter(
    (c) => c.team !== car.team && c.demoTime === 0
  );
  const covered = opponents.some(
    (c) =>
      Math.abs(c.p.z - dir * C.halfLength) < 18 && Math.abs(c.p.x - hit.x) < 9
  );
  if (!covered) return null;
  let best = null,
    value = -Infinity;
  for (const other of sim.cars) {
    if (
      other.id === car.id ||
      other.team !== car.team ||
      other.demoTime > 0 ||
      other.disconnected
    )
      continue;
    const advance = (other.p.z - hit.z) * dir,
      side = Math.abs(other.p.x - hit.x),
      length = distance(other.p, hit);
    if (advance < 4 || advance > 28 || side < 5 || side > 28 || length > 33)
      continue;
    const target = other.p.clone().addScaledVector(other.v, 0.35);
    target.y = 0;
    clampToPitch(target, 3);
    const lane = target.clone().sub(hit).setY(0),
      denom = lane.lengthSq();
    let clearance = 30;
    for (const enemy of opponents) {
      const fraction = clamp(
        enemy.p.clone().sub(hit).dot(lane) / Math.max(denom, 0.01),
        0,
        1
      );
      clearance = Math.min(
        clearance,
        distance(enemy.p, hit.clone().addScaledVector(lane, fraction))
      );
    }
    if (clearance < 3.2) continue;
    const score = advance + Math.min(clearance, 12) * 1.5 - length * 0.3;
    if (score > value) {
      value = score;
      best = target;
    }
  }
  return best ? out.copy(best) : null;
}
function intercept(car, sim, profile) {
  const prediction = sim.prediction;
  for (const point of prediction.samples) {
    const time = point.t - (sim.elapsed - prediction.generatedAt);
    if (
      time < 0.08 ||
      time > profile.horizon ||
      point.p.y >
        (sim.options.mode === 'hoops'
          ? Math.max(7, profile.maxHeight)
          : profile.maxHeight)
    )
      continue;
    if (arrivalTime(car, point.p) <= time + 0.12) return point.p;
  }
  return prediction.at(
    clamp(distance(car.p, sim.ball.p) / 18, 0.12, profile.horizon),
    sim.elapsed
  ).p;
}
export function chooseShotTarget(car, sim, hit, out = new V()) {
  if (sim.options.mode === 'hoops')
    return out.set(
      clamp(hit.x * 0.15, -2, 2),
      HOOPS.height + 2,
      (car.team ? -1 : 1) * HOOPS.z
    );
  const dir = car.team ? -1 : 1,
    goalZ = dir * C.halfLength;
  let best = -Infinity,
    bestX = 0;
  for (const x of [-C.goalWidth + 2, 0, C.goalWidth - 2]) {
    let margin = 12;
    for (const defender of sim.cars) {
      if (
        defender.team === car.team ||
        defender.demoTime > 0 ||
        Math.abs(defender.p.z - goalZ) > 22
      )
        continue;
      margin = Math.min(
        margin,
        Math.abs(x - defender.p.x) -
          0.35 * Math.max(0, 8 - Math.abs(defender.p.z - goalZ))
      );
    }
    const value = margin - Math.abs(x - hit.x) * 0.055;
    if (value > best) {
      best = value;
      bestX = x;
    }
  }
  return out.set(bestX, 0, goalZ);
}
function plan(car, sim, profile, state) {
  const now = sim.elapsed,
    ball = sim.ball,
    dir = car.team ? -1 : 1,
    personality = car.botStyle || sim.options.botStyle,
    reserve = Math.max(
      6,
      profile.boost +
        (personality === 'keeper' ? 12 : personality === 'attacker' ? -8 : 0)
    ),
    role = roleFor(car, sim),
    threat = sim.prediction.goalThreat(car.team, now),
    hit = intercept(car, sim, profile),
    target = state.target,
    forward = fwd.clone().applyQuaternion(car.q),
    r = right.clone().applyQuaternion(car.q),
    ownGoal = -dir * (sim.options.mode === 'hoops' ? HOOPS.z : C.halfLength);
  state.role = role;
  const assignments = teamAssignments(sim, car.team);
  state.teamRole =
    role === 'attack'
      ? 'challenger'
      : car.id === assignments.last
        ? 'last-man'
        : 'second-man';
  state.intent = role === 'attack' ? 'shoot' : 'rotate';
  state.targetHeight = hit.y;
  if (kickoffActive(sim)) {
    state.intent = role === 'attack' ? 'kickoff' : 'kickoff-cover';
    if (role === 'attack') target.copy(ball.p);
    else target.set(car.p.x * 0.25, 0, ownGoal + dir * 13);
  } else if (role === 'support') {
    const teammates = sim.cars
        .filter(
          (c) =>
            c.team === car.team &&
            c.id !== sim.botRoles[car.team]?.striker &&
            c.demoTime === 0
        )
        .sort((a, b) => a.id - b.id),
      index = Math.max(
        0,
        teammates.findIndex((c) => c.id === car.id)
      );
    if (threat || ball.p.z * dir < -12) {
      state.intent = 'cover';
      target.set(
        (ball.p.x >= 0 ? -1 : 1) * (C.goalWidth - 2 - index * 0.7),
        0,
        ownGoal + dir * (4.5 + index * 4)
      );
    } else {
      const lane = (index % 2 ? 1 : -1) * 7;
      target.set(
        clamp(ball.p.x * 0.4 + lane, -24, 24),
        0,
        clamp(
          ball.p.z - dir * (15 + index * 6),
          -C.halfLength + 5,
          C.halfLength - 5
        )
      );
      if (
        state.teamRole === 'last-man' &&
        sim.cars.filter((c) => c.team === car.team).length >= 3
      )
        target.z = clamp(
          ball.p.z - dir * 24,
          -C.halfLength + 6,
          C.halfLength - 6
        );
    }
  } else {
    const goal = chooseShotTarget(car, sim, hit, state.aim);
    if (
      profile.dodge &&
      !threat &&
      choosePassTarget(car, sim, hit, state.passAim)
    ) {
      goal.copy(state.passAim);
      state.intent = 'pass';
    }
    if (ball.p.z * dir < -20) {
      state.intent = 'clear';
      goal.set((ball.p.x >= 0 ? 1 : -1) * 25, 0, dir * 12);
    }
    const shot = state.shot.copy(goal).sub(hit).setY(0).normalize(),
      wrongSide = state.delta.copy(car.p).sub(ball.p).dot(shot) > -0.5;
    target
      .copy(hit)
      .addScaledVector(
        shot,
        distance(car.p, hit) > 4
          ? personality === 'attacker'
            ? -1.1
            : -2.1
          : 0.3
      );
    target.y = 0;
    if (threat) {
      state.intent = 'save';
      target.copy(hit).setY(0);
    } else if (wrongSide) {
      state.intent = 'position';
      target.copy(ball.p).addScaledVector(shot, -3.5);
      if (Math.abs(car.p.x - ball.p.x) < 5.5)
        target.x += (car.id % 2 ? 1 : -1) * 5.5;
      const nearest = sim.cars
        .filter((c) => c.team !== car.team && c.demoTime === 0)
        .sort((a, b) => distance(a.p, ball.p) - distance(b.p, ball.p))[0];
      if (
        profile !== BOT_LEVELS.rookie &&
        ball.p.z * dir < -8 &&
        nearest &&
        distance(nearest.p, ball.p) < 9 &&
        distance(car.p, ball.p) < 20
      ) {
        state.intent = 'shadow';
        target.set(
          clamp(ball.p.x * 0.72, -C.goalWidth + 2, C.goalWidth - 2),
          0,
          clamp(ball.p.z - dir * 6, -C.halfLength + 4, C.halfLength - 4)
        );
      }
    }
  }
  if (
    profile === BOT_LEVELS.expert &&
    role === 'attack' &&
    !threat &&
    !kickoffActive(sim) &&
    !['save', 'clear', 'shadow', 'position'].includes(state.intent)
  ) {
    const opponent = sim.cars.find(
        (c) => c.id === sim.lastTouch && c.team !== car.team && c.demoTime === 0
      ),
      near = distance(car.p, ball.p),
      covered = sim.cars.some(
        (c) =>
          c.team === car.team &&
          c.id !== car.id &&
          c.demoTime === 0 &&
          (ball.p.z - c.p.z) * dir > 5
      );
    if (
      now >= state.nextFake &&
      covered &&
      opponent &&
      now - sim.lastTouchTime < 1 &&
      near > 7 &&
      near < 13 &&
      distance(opponent.p, ball.p) < 5
    ) {
      state.fakeUntil = now + 0.38;
      state.nextFake = now + 7;
    }
    if (now < state.fakeUntil) {
      state.intent = 'fake-challenge';
      target.copy(ball.p).addScaledVector(new V(0, 0, -dir), 6);
      target.x += (car.id % 2 ? 1 : -1) * 2;
    }
  }
  if (
    personality === 'keeper' &&
    role === 'support' &&
    !threat &&
    !kickoffActive(sim)
  ) {
    state.intent = 'cover';
    target.set(clamp(ball.p.x * 0.35, -6, 6), 0, ownGoal + dir * 6);
  }
  if (
    !threat &&
    !kickoffActive(sim) &&
    car.boost < reserve &&
    distance(car.p, ball.p) > 12
  ) {
    let best = null,
      bestCost = Infinity;
    for (const pad of sim.pads) {
      if (pad.timer > 0) continue;
      if (state.intent === 'cover' && Math.abs(pad.p.z - ownGoal) > 22)
        continue;
      const cost =
        distance(car.p, pad.p) +
        0.65 * distance(pad.p, target) -
        (pad.big ? 2 : 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = pad;
      }
    }
    if (best && distance(car.p, best.p) < 16) {
      target.copy(best.p);
      target.y = 0;
      state.intent = 'boost';
    }
  }
  target.x = clamp(
    target.x + Math.sin(now * 0.8 + car.id * 4.3) * profile.error,
    -C.halfWidth + 3,
    C.halfWidth - 3
  );
  target.z = clamp(target.z, -C.halfLength + 1, C.halfLength - 1);
  clampToPitch(target, 1.2);
  const delta = state.delta.copy(target).sub(car.p).setY(0),
    angle = Math.atan2(delta.dot(r), delta.dot(forward)),
    dist = delta.length(),
    speed = car.v.dot(forward),
    cornerSpeed = clamp(
      (personality === 'attacker' ? 21 : 18) / (1 + Math.abs(angle) * 2),
      4,
      C.maxSpeed
    );
  let throttle = speed > cornerSpeed + 1 ? -1 : 1,
    steer = clamp(angle * profile.steer, -1, 1);
  if (Math.abs(angle) > 2.3 && dist < 6) {
    throttle = -0.8;
    steer = -steer;
  }
  const command = state.drive;
  Object.assign(command, {
    throttle,
    steer,
    pitch: 0,
    roll: 0,
    boost:
      !['shadow', 'fake-challenge'].includes(state.intent) &&
      Math.abs(angle) < 0.22 &&
      dist > 7 &&
      car.boost > reserve &&
      speed < 22.8 &&
      (profile !== BOT_LEVELS.rookie || dist > 22),
    drift: profile.dodge && Math.abs(angle) > 1.1 && Math.abs(speed) > 9,
    jump: false,
  });
  const nearBall = distance(car.p, ball.p);
  if (
    car.grounded &&
    now >= state.nextJump &&
    Math.abs(angle) < 0.5 &&
    ![
      'position',
      'boost',
      'rotate',
      'cover',
      'kickoff-cover',
      'shadow',
      'fake-challenge',
    ].includes(state.intent)
  ) {
    const aerial =
        role === 'attack' &&
        (ball.p.y > 1.4 ||
          (sim.options.mode === 'hoops' && ball.p.z * dir > 10)) &&
        ball.p.y <
          (sim.options.mode === 'hoops'
            ? Math.max(7, profile.maxHeight)
            : profile.maxHeight) &&
        nearBall < (profile.dodge ? clamp((ball.p.y - 1) * 1.6, 4.5, 12) : 4.5),
      dodge =
        profile.dodge &&
        role === 'attack' &&
        ball.p.y < 1.4 &&
        nearBall > 5 &&
        nearBall < 9 &&
        speed > 10 &&
        Math.abs(angle) < 0.13;
    if (aerial || dodge) {
      state.jumpUntil = now + (aerial ? 0.18 : 0.075);
      state.secondAt = profile.dodge ? now + (aerial ? 0.25 : 0.16) : Infinity;
      state.secondKind = dodge ? 'dodge' : 'double';
      state.nextJump = now + 1.4;
    }
  }
  state.nextThink = now + profile.think;
}
export function botInput(car, sim) {
  const profile =
      BOT_LEVELS[car.botDifficulty || sim.options.difficulty] || BOT_LEVELS.pro,
    now = sim.elapsed;
  car.botState ??= {
    nextThink: -Infinity,
    nextJump: 0,
    jumpUntil: 0,
    secondAt: Infinity,
    secondKind: 'double',
    target: new V(),
    aim: new V(),
    passAim: new V(),
    shot: new V(),
    delta: new V(),
    drive: {},
    output: {},
    stuck: 0,
    recoverAt: 0,
    fakeUntil: 0,
    nextFake: 0,
  };
  const state = car.botState;
  if (
    sim.goAt !== undefined &&
    !sim.clockStarted &&
    now < sim.goAt + profile.reaction
  )
    return {};
  sim.prediction.update(sim.ball, now);
  if (now >= state.nextThink) plan(car, sim, profile, state);
  const out = Object.assign(state.output, state.drive);
  out.jump =
    now < state.jumpUntil ||
    (now >= state.secondAt && now < state.secondAt + 0.075);
  const forward = fwd.clone().applyQuaternion(car.q),
    r = right.clone().applyQuaternion(car.q);
  if (car.grounded && car.normal.y < 0.6 && car.p.y > 2) {
    // Take the driveable wall back to the pitch instead of boosting indefinitely.
    out.boost = false;
    out.drift = false;
    if (forward.y > 0.35) {
      out.throttle = -1;
      out.steer = 0;
    } else {
      out.throttle = 1;
      out.steer = clamp(Math.atan2(-r.y, -forward.y) * 2, -1, 1);
    }
  } else if (!car.grounded) {
    const upY = up.clone().applyQuaternion(car.q).y;
    if (
      upY < -0.65 &&
      car.p.y < 1.2 &&
      Math.abs(car.v.y) < 0.6 &&
      now >= state.recoverAt
    ) {
      state.jumpUntil = now + 0.07;
      state.recoverAt = now + 1;
      out.jump = true;
      out.pitch = out.roll = 0;
      out.boost = false;
    } else {
      const chasing =
          (profile.dodge || sim.options.mode === 'hoops') &&
          state.role === 'attack' &&
          state.targetHeight > 1.4 &&
          distance(car.p, sim.ball.p) < 12 &&
          car.airTime < 1.8,
        desired = chasing
          ? Math.atan2(
              state.targetHeight -
                car.p.y +
                (sim.options.mode === 'hoops' ? 1.5 : 0.2),
              Math.max(2, distance(car.p, sim.ball.p))
            )
          : 0;
      out.pitch = clamp(
        (Math.asin(clamp(forward.y, -1, 1)) - desired) * 3 - car.omega.x * 0.12,
        -1,
        1
      );
      out.roll = clamp(r.y * 4 + car.omega.z * 0.1, -1, 1);
      const aim = state.delta
        .copy(sim.prediction.at(0.2, sim.elapsed).p)
        .sub(car.p)
        .normalize();
      out.boost =
        chasing &&
        forward.dot(aim) > 0.88 &&
        car.boost > 6 &&
        car.p.y < profile.maxHeight + 1;
      if (now >= state.secondAt && now < state.secondAt + 0.075) {
        if (state.secondKind === 'double') {
          out.throttle = out.steer = out.pitch = out.roll = 0;
        } else {
          out.pitch = 1;
          out.steer = out.roll = 0;
        }
      }
    }
  }
  if (car.v.length() < 0.5 && distance(car.p, state.target) > 4)
    state.stuck += C.step;
  else state.stuck = 0;
  if (state.stuck > 1.6) {
    out.throttle = -1;
    out.steer = car.id % 2 ? 1 : -1;
    out.boost = false;
    if (state.stuck > 2.4) state.stuck = 0;
  }
  return out;
}
