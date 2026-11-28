import test from 'node:test';
import assert from 'node:assert/strict';
import {SnapshotTiming} from '../dist/network-tuning.js';

test('steady delivery earns a one-frame render buffer without changing a latency measurement', () => {
  const timing = new SnapshotTiming();
  for (let n = 0; n < 150; n++) timing.receive(n, n / 30, (n * 1000) / 30);
  assert.ok(timing.delay >= 0.034 && timing.delay < 0.039);
  assert.ok(timing.diagnostics().steadySnapshots >= 140);
  assert.equal('ping' in timing.diagnostics(), false);
});
test('jitter and missing snapshots restore safety margin then settle after recovery', () => {
  const timing = new SnapshotTiming();
  let sequence = 0;
  for (let n = 0; n < 150; n++)
    timing.receive(++sequence, n / 30, (n * 1000) / 30);
  const steady = timing.delay;
  for (let n = 150; n < 180; n++) {
    sequence += n % 4 === 0 ? 2 : 1;
    timing.receive(sequence, n / 30, (n * 1000) / 30 + (n % 2 ? 65 : 0));
  }
  assert.ok(timing.delay > steady + 0.025 && timing.delay <= 0.16);
  assert.ok(timing.gaps > 0);
  for (let n = 180; n < 450; n++)
    timing.receive(++sequence, n / 30, (n * 1000) / 30 + 65);
  assert.ok(timing.delay < 0.04);
  assert.ok(timing.redundancy >= 4 && timing.redundancy <= 12);
});
test('new packet numbers cannot rewind the snapshot clock and a phase reset restores warmup', () => {
  const timing = new SnapshotTiming();
  timing.receive(1, 1, 1000);
  timing.receive(2, 1.033, 1033);
  const before = timing.diagnostics();
  assert.equal(timing.receive(3, 0.9, 1040), false);
  assert.equal(timing.receive(3, 1.066, 1020), false);
  assert.deepEqual(timing.diagnostics(), before);
  assert.equal(timing.receive(3, 0, 1040, true), true);
  assert.equal(timing.delay, 0.05);
  assert.equal(timing.steady, 0);
});
