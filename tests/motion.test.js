import test from 'node:test';
import assert from 'node:assert/strict';
import { AimTracker } from '../src/input/aim.js';
import { SwingGate } from '../src/input/swing.js';
import { MotionController } from '../src/input/controller.js';

function pose(dx = 0, dy = 0, scale = 1) {
  const points = {
    leftShoulder: [0.4, 0.35], rightShoulder: [0.6, 0.35],
    leftWrist: [0.45, 0.55], rightWrist: [0.55, 0.55],
  };
  return { keypoints: Object.entries(points).map(([part, [x, y]]) => ({
    part, score: 0.99, position: { x: (x + dx) * scale, y: (y + dy) * scale },
  })) };
}

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

test('fixed calibration reaches all nine target centers with continuous body movement', () => {
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      const tracker = new AimTracker({ emaAlpha: 1 });
      tracker.update(pose(), 0);
      const x = (column + 0.5) / 3, y = (row + 0.5) / 3;
      tracker.update(pose(-(x - 0.5) * 0.4, (y - 0.5) * 0.4), 0.1);
      close(tracker.snapshot().x, x);
      close(tracker.snapshot().y, y);
    }
  }
});

test('absolute movement of shoulders and hands is preserved and mirror is applied once', () => {
  const tracker = new AimTracker({ emaAlpha: 1 });
  tracker.update(pose(), 0);
  tracker.update(pose(-0.1, 0.1), 0.1);
  close(tracker.snapshot().x, 0.75);
  close(tracker.snapshot().y, 0.75);
  tracker.update(pose(-0.1, 0.1), 0.2);
  close(tracker.snapshot().x, 0.75);
  close(tracker.reference.x, 0.5);
  const direct = new AimTracker({ emaAlpha: 1, mirror: false });
  direct.update(pose(), 0);
  direct.update(pose(0.1), 0.1);
  close(direct.snapshot().x, 0.75);
});

test('PoseNet pixels and normalized coordinates produce the same aim', () => {
  const normalized = new AimTracker({ emaAlpha: 1 });
  const pixels = new AimTracker({ emaAlpha: 1 });
  normalized.update(pose(), 0);
  pixels.update(pose(0, 0, 400), 0, 400, 400);
  normalized.update(pose(-0.1, -0.1), 0.1);
  pixels.update(pose(-0.1, -0.1, 400), 0.1, 400, 400);
  assert.deepEqual(normalized.snapshot(), pixels.snapshot());
});

test('invalid, missing and out of frame joints do not refresh aim or calibration', () => {
  for (const mutate of [
    value => { value.keypoints[0].score = 0.1; },
    value => { value.keypoints[2].position.x = -0.1; },
    value => { value.keypoints[3].position.y = 1.1; },
    value => { value.keypoints[2].position.x = NaN; },
    value => { value.keypoints.pop(); },
    value => { value.keypoints[0].position.x = value.keypoints[1].position.x; },
  ]) {
    const tracker = new AimTracker();
    const invalid = pose();
    mutate(invalid);
    assert.equal(tracker.update(invalid, 0), false);
    assert.equal(tracker.reference, null);
    tracker.update(pose(), 0);
    const before = tracker.snapshot();
    assert.equal(tracker.update(invalid, 0.3), false);
    assert.deepEqual(tracker.snapshot(), before);
    assert.equal(tracker.validAt(0.3), false);
  }
});

test('aim expiration, smoothing, clamping and reset preserve input boundaries', () => {
  const tracker = new AimTracker({ emaAlpha: 0.35 });
  assert.equal(tracker.validAt(0), false);
  tracker.update(pose(), 1);
  assert.equal(tracker.validAt(1.25), true);
  assert.equal(tracker.validAt(1.251), false);
  assert.equal(tracker.validAt(0.9), false);
  tracker.update(pose(-0.2), 1.1);
  close(tracker.snapshot().x, 0.675);
  const before = tracker.snapshot();
  tracker.update(pose(), 1.05);
  assert.deepEqual(tracker.snapshot(), before);
  const independent = tracker.snapshot();
  independent.x = -100;
  close(tracker.snapshot().x, 0.675);
  tracker.reset();
  assert.deepEqual(tracker.snapshot(), { x: 0.5, y: 0.5, time: -Infinity });
});

const release = (gate, time, valid = true) => gate.update({ swing: 0.05, nonSwing: 0.95, valid, frameTime: time });
const swing = (gate, time, valid = true) => gate.update({ swing: 0.95, nonSwing: 0.05, valid, frameTime: time });

test('an initial high classifier score emits once without a prepared non-swing posture', () => {
  const gate = new SwingGate();
  const first = swing(gate, 0);
  assert.equal(first.triggered, true);
  assert.equal(first.canAim, false);
  assert.equal(first.latched, true);
  assert.equal(first.reason, 'triggered');
  for (let i = 1; i < 100; i++) {
    const held = swing(gate, i / 10);
    assert.equal(held.triggered, false);
    assert.equal(held.reason, 'held-swing');
  }
});

test('uncertain non-swing confidence permits aim before a swing without a preparation threshold', () => {
  const gate = new SwingGate();
  const state = gate.update({ swing: 0.6, nonSwing: 0.4, valid: true, frameTime: 0 });
  assert.equal(state.canAim, true);
  assert.equal(state.nonSwing, state.canAim);
  assert.equal(state.armed, true);
  assert.equal(gate.update({ swing: 0.76, nonSwing: 0.24, valid: true, frameTime: 0.1 }).triggered, true);
});

test('falling swing probability releases a latch without high non-swing confidence', () => {
  const gate = new SwingGate();
  swing(gate, 0);
  const low = time => gate.update({ swing: 0.45, nonSwing: 0.55, valid: true, frameTime: time });
  assert.equal(low(0.3).canAim, false);
  assert.equal(low(0.4).canAim, true);
  assert.equal(swing(gate, 0.5).triggered, true);
});

test('invalid classifier vectors and intermediate scores never release a latched swing', () => {
  for (const invalid of [
    { swing: 0.05, nonSwing: 0.95, valid: false },
    { swing: 0, nonSwing: 0, valid: true },
    { swing: NaN, nonSwing: 1, valid: true },
    { swing: 0.6, nonSwing: 0.4, valid: true },
  ]) {
    const gate = new SwingGate();
    assert.equal(swing(gate, 0).triggered, true);
    release(gate, 0.3);
    assert.equal(gate.update({ ...invalid, frameTime: 0.4 }).canAim, false);
    assert.equal(release(gate, 0.5).armed, false);
    assert.equal(swing(gate, 0.6).triggered, false);
    release(gate, 0.7);
    assert.equal(release(gate, 0.8).armed, true);
    assert.equal(swing(gate, 0.9).triggered, true);
  }
});

test('both stable release and elapsed cooldown are needed to repeat a swing', () => {
  const gate = new SwingGate();
  release(gate, 0);
  release(gate, 0.01);
  assert.equal(swing(gate, 0.02).triggered, true);
  release(gate, 0.03);
  assert.equal(release(gate, 0.04).nonSwing, true);
  assert.equal(swing(gate, 0.05).triggered, false);
  assert.equal(swing(gate, 0.3).triggered, false);
  release(gate, 0.31);
  release(gate, 0.32);
  assert.equal(swing(gate, 0.33).triggered, true);
});

test('duplicate and out-of-order frames cannot arm the gate or emit events', () => {
  const gate = new SwingGate();
  assert.equal(swing(gate, 1).triggered, true);
  release(gate, 1.1);
  assert.equal(release(gate, 1.1).reason, 'stale-frame');
  assert.equal(release(gate, 0.9).armed, false);
  assert.equal(gate.releaseCount, 1);
  release(gate, 1.2);
  assert.equal(swing(gate, 1.3).triggered, true);
  assert.equal(swing(gate, 1.3).triggered, false);
});

test('suspension requires release and preserves cooldown, including discarded high edges', () => {
  const gate = new SwingGate();
  assert.equal(swing(gate, 1).triggered, true);
  gate.reset();
  assert.equal(gate.lastSwingTime, 1);
  assert.equal(swing(gate, 1.01).triggered, false);
  release(gate, 1.02);
  release(gate, 1.03);
  assert.equal(swing(gate, 1.04).reason, 'cooldown');
  assert.equal(swing(gate, 2).triggered, false);
  release(gate, 2.1);
  release(gate, 2.2);
  assert.equal(swing(gate, 2.3).triggered, true);
});

test('motion controller snapshots pre-swing aim, captured pitch and input frame time', () => {
  const events = [];
  const engine = { time: 0, pitch: { id: 'captured-pitch' }, swing(event) { events.push(event); return event; } };
  const controller = new MotionController({ input: { emaAlpha: 1, jointConfidence: 0.5 }, ai: {} }, engine);
  const frame = frameTime => ({ frameTime, pitchId: 'captured-pitch' });
  const quiet = coordinates => ({ pose: coordinates, swing: 0.05, nonSwing: 0.95 });
  controller.process(quiet(pose()), frame(0));
  controller.process(quiet(pose()), frame(0.1));
  controller.process(quiet(pose(-0.05)), frame(0.2));
  const preSwing = controller.aim.snapshot();
  close(preSwing.x, 0.625);
  engine.time = 0.35;
  const event = controller.process({ pose: pose(-0.2, -0.3), swing: 0.95, nonSwing: 0.05 }, frame(0.3));
  assert.deepEqual(event.aim, preSwing);
  assert.deepEqual(controller.aim.snapshot(), preSwing);
  assert.equal(event.pitchId, 'captured-pitch');
  assert.equal(event.frameTime, 0.3);
  assert.equal(event.resultTime, 0.35);
  assert.equal(events.length, 1);
  assert.equal(controller.process({ pose: pose(), swing: 0.95, nonSwing: 0.05 }, frame(0.4)), null);
  controller.reset();
  assert.deepEqual(controller.aim.snapshot(), preSwing);
  assert.equal(controller.process({ pose: pose(), swing: 0.95, nonSwing: 0.05 }, frame(0.5)), null);
  controller.reset({ calibration: true });
  assert.equal(controller.aim.reference, null);
});
