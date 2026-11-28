import test from 'node:test';
import assert from 'node:assert/strict';
import {Simulation, C} from '../dist/physics.js';
import {GuestReplica, makeState} from '../dist/network-state.js';
function fixture() {
  const sim = new Simulation({humanIds: [0, 1]});
  sim.phase = 'playing';
  sim.cars[0].p.set(25, C.carHeight, 25);
  sim.cars[1].p.set(0, C.carHeight, 0);
  sim.cars[1].q.identity();
  sim.ball.p.set(0, C.ballRestHeight, 1.4);
  const replica = new GuestReplica(sim, 1);
  replica.receive(makeState(sim, 1, 0, 'contact'), 0);
  replica.setLatency(200);
  return {sim, replica};
}
function touch(replica) {
  replica.predicted.p.set(0, C.carHeight, 0);
  replica.predicted.q.identity();
  replica.predicted.v.set(0, 0, 15);
  replica.predictedBall.p.set(0, C.ballRestHeight, 1.4);
  replica.predictedBall.v.set(0, 0, 0);
  replica.predictedBall.spin.set(0, 0, 0);
  replica.step({throttle: 1});
}
test('an ACK for an earlier dribble touch cannot erase a newer physical contact', () => {
  const {sim, replica} = fixture();
  for (let i = 0; i < 5; i++) touch(replica);
  assert.ok(replica.predictedBall.v.length() > 10);
  assert.ok(replica.diagnostics().renewedBallContacts >= 3);
  const latest = replica.predictedBall.p.clone(),
    packet = makeState(sim, 2, 1, 'contact');
  packet.elapsed = 0.04;
  replica.receive(packet, 40);
  assert.ok(replica.predictedBall.p.distanceTo(latest) < 1e-8);
  assert.ok(replica.localTouch.n > packet.ack);
  const confirmed = makeState(sim, 3, 5, 'contact');
  confirmed.elapsed = 0.06;
  confirmed.ball.p = [-8, 2, -8];
  confirmed.ball.v = [0, 0, 0];
  replica.receive(confirmed, 60);
  assert.equal(replica.localTouch, null);
  assert.ok(replica.predictedBall.p.x < -7);
});
test('continuous predicted touches still yield to an authoritative remote hit and a bounded deadline', () => {
  for (const reason of ['remote', 'deadline']) {
    const {sim, replica} = fixture();
    for (let n = 0; n < 8; n++) touch(replica);
    const packet = makeState(sim, 2, 0, 'contact');
    packet.elapsed = 0.05;
    packet.ball.p = [-8, 2, -8];
    packet.ball.v = [0, 0, 0];
    if (reason === 'remote') {
      packet.ball.lastTouch = 0;
      packet.ball.lastTouchTime = 0.04;
    }
    replica.receive(packet, reason === 'deadline' ? 800 : 60);
    assert.equal(replica.localTouch, null, reason);
    assert.ok(replica.predictedBall.p.x < -7, reason);
  }
});
test('a newer sequence with older simulation time cannot rewind confirmed state', () => {
  const {sim, replica} = fixture();
  const packet = makeState(sim, 2, 0, 'contact');
  packet.elapsed = 0.2;
  assert.equal(replica.receive(packet, 200), true);
  const old = makeState(sim, 3, 0, 'contact');
  old.elapsed = 0.1;
  assert.equal(replica.receive(old, 210), false);
  assert.equal(replica.lastSequence, 2);
});

test('a reliable rounded match-end event survives the preceding high-precision binary clock', () => {
  const {sim, replica} = fixture();
  const state = makeState(sim, 2, 0, 'contact');
  state.elapsed = 0.125333;
  assert.equal(replica.receive(state, 125), true);
  const ended = makeState(sim, 3, 0, 'contact');
  ended.elapsed = 0.125;
  ended.phase = 'ended';
  ended.score = [2, 1];
  assert.equal(replica.receive(ended, 126), true);
  assert.equal(replica.sim.phase, 'ended');
  assert.deepEqual(replica.sim.score, [2, 1]);
  assert.equal(replica.lastElapsed, 0.125333);
});
