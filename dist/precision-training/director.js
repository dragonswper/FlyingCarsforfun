import {canPractice} from './ball-controls.js';
import {validatePack, randomizedShot} from './packs.js';
import {Vector3} from '../vendor/three.module.js';
import {carSupport} from '../arena.js';

// Custom attempts remain practice: their time/results never enter career or rank.
export class CustomTrainingDirector {
  constructor(sim, pack, {index = 0, mirror = false, randomization = 0} = {}) {
    if (!canPractice(sim))
      throw Error('Custom training requires local solo free play.');
    this.sim = sim;
    this.pack = validatePack(pack);
    this.index = Math.max(
      0,
      Math.min(this.pack.shots.length - 1, Number.isInteger(index) ? index : 0)
    );
    this.mirror = mirror === true;
    this.randomization = Math.max(0, Math.min(3, Number(randomization) || 0));
    this.attempt = 0;
    this.completed = new Set();
    this.reset();
  }
  reset() {
    const s = this.sim;
    s.phase = 'playing';
    s.resetPractice();
    s.score = [0, 0];
    s.lastTouch = -1;
    s.lastTouchTime = -99;
    s.touchHistory = [];
    s.events.length = s.replay.length = 0;
    s.clockStarted = false;
    s.recordReplay = false;
    this.attempt++;
    const shot = (this.currentShot = randomizedShot(
      this.pack.shots[this.index],
      {
        mirror: this.mirror,
        amount: this.randomization,
        seed: this.index * 65537 + this.attempt,
      }
    ));
    const c = s.cars[0];
    c.p.fromArray(shot.car.p);
    c.q.fromArray(shot.car.q);
    c.v.fromArray(shot.car.v);
    c.omega.set(0, 0, 0);
    c.boost = shot.car.boost;
    c.normal.set(0, 1, 0);
    // resetPractice clears held jump, dodge, demolition and wheel reset state.
    // Airborne starts receive the same available second jump as an airborne setup.
    const up = new Vector3(0, 1, 0),
      support = carSupport(c, up);
    c.p.y = Math.max(c.p.y, support);
    c.grounded =
      c.p.y <= support + 0.03 && up.clone().applyQuaternion(c.q).y > 0.7;
    c.canDouble = !c.grounded;
    c.hitCooldown = c.extraHitCooldown = 0;
    for (const key of [
      'goals',
      'shots',
      'saves',
      'assists',
      'score',
      'touches',
      'demos',
    ])
      c[key] = 0;
    s.ball.p.fromArray(shot.ball.p);
    s.ball.v.fromArray(shot.ball.v);
    s.ball.spin.fromArray(shot.ball.spin);
    s.ball.q.identity();
    s.pads.forEach((p) => (p.timer = 0));
    s.prediction.invalidate();
    this.time = 0;
    this.status = 'running';
    this.outcome = null;
    this.startTouches = c.touches;
    return true;
  }
  step(dt) {
    if (this.status !== 'running' || !Number.isFinite(dt) || dt <= 0) return;
    this.time += Math.min(0.1, dt);
    const s = this.sim,
      c = s.cars[0],
      shot = this.currentShot;
    const touch = s.lastTouch === c.id && c.touches > this.startTouches;
    const success =
      shot.objective === 'goal'
        ? s.score[0] > 0 && touch
        : shot.objective === 'touch'
          ? touch
          : shot.objective === 'aerial'
            ? touch && s.ball.p.y >= shot.minHeight
            : touch && s.ball.v.z > 1 && s.score[1] === 0;
    if (success) this.finish(true);
    else if (
      s.phase === 'goal' ||
      s.phase === 'ended' ||
      this.time >= shot.limit
    )
      this.finish(false);
  }
  finish(success) {
    if (this.status !== 'running') return false;
    this.status = 'result';
    if (success) this.completed.add(this.index);
    this.outcome = {success, time: this.time};
    return true;
  }
  next() {
    if (this.index >= this.pack.shots.length - 1) return false;
    this.index++;
    this.reset();
    return true;
  }
  previous() {
    if (this.index <= 0) return false;
    this.index--;
    this.reset();
    return true;
  }
  rewind(metadata) {
    if (
      !metadata ||
      metadata.index !== this.index ||
      metadata.attempt !== this.attempt ||
      !Number.isFinite(metadata.time) ||
      metadata.time < 0 ||
      metadata.time > this.currentShot.limit
    )
      return false;
    this.time = metadata.time;
    this.status = 'running';
    this.outcome = null;
    this.completed.delete(this.index);
    return true;
  }
  metadata() {
    return {index: this.index, attempt: this.attempt, time: this.time};
  }
  state() {
    return {
      custom: true,
      pack: this.pack.name,
      index: this.index,
      shots: this.pack.shots.length,
      attempt: this.attempt,
      time: this.time,
      status: this.status,
      outcome: this.outcome,
      complete: this.completed.size,
      mirror: this.mirror,
      randomisation: this.randomization,
    };
  }
}
