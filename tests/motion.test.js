import test from 'node:test';
import assert from 'node:assert/strict';
import { AimTracker } from '../src/input/aim.js';
import { SwingGate } from '../src/input/swing.js';
import { MotionController } from '../src/input/controller.js';
import { readFileSync } from 'node:fs';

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
const { ai: gateConfig } = JSON.parse(readFileSync(new URL('../public/config/game.json', import.meta.url), 'utf8'));
const newGate = settings => new SwingGate({ ...gateConfig, ...settings });

test('initial high Swing probability emits once without preparation, even when held for seconds', () => {
  const gate = newGate();
  assert.equal(swing(gate, 0).triggered, true);
  for (let i = 1; i < 100; i++) assert.equal(swing(gate, i / 10).triggered, false);
});

test('Swing probability alone is sufficient; other class names and probabilities are not required', () => {
  const gate = newGate();
  assert.equal(gate.update({ swing: 0.6, frameTime: 0 }).armed, true);
  assert.equal(gate.update({ swing: gateConfig.swingThreshold, frameTime: 0.1 }).triggered, true);
});

test('a brief probability dip cannot split one continuous swing', () => {
  const gate = newGate();
  assert.equal(swing(gate, 0).triggered, true);
  release(gate, 1);
  assert.equal(release(gate, 1 + gateConfig.releaseDuration / 2).latched, true);
  assert.equal(swing(gate, 1 + gateConfig.releaseDuration * 0.75).triggered, false);
  release(gate, 2);
  assert.equal(release(gate, 2 + gateConfig.releaseDuration).armed, true);
  assert.equal(swing(gate, 3).triggered, true);
});

test('release duration uses elapsed time instead of two frames and is strict below the threshold', () => {
  const gate = newGate();
  swing(gate, 0);
  release(gate, 1);
  assert.equal(release(gate, 1.01).latched, true);
  assert.equal(gate.update({ swing: gateConfig.releaseThreshold, frameTime: 1.1 }).reason, 'waiting-release');
  release(gate, 2);
  assert.equal(release(gate, 2 + gateConfig.releaseDuration - 0.001).armed, false);
  assert.equal(release(gate, 2 + gateConfig.releaseDuration).armed, true);
  assert.equal(swing(gate, 3).triggered, true);
});

test('invalid vectors interrupt release and can never rearm a latched motion', () => {
  for (const invalid of [
    { swing: 0.05, nonSwing: 0.95, valid: false },
    { swing: 0, nonSwing: 0, valid: true },
    { swing: NaN, nonSwing: 1, valid: true },
    { swing: 0.6, nonSwing: 0.4, valid: true },
  ]) {
    const gate = newGate();
    assert.equal(swing(gate, 0).triggered, true);
    release(gate, 1);
    assert.equal(gate.update({ ...invalid, frameTime: 1 + gateConfig.releaseDuration }).latched, true);
    release(gate, 2);
    assert.equal(release(gate, 2 + gateConfig.releaseDuration / 2).armed, false);
    assert.equal(swing(gate, 3).triggered, false);
    release(gate, 4);
    assert.equal(release(gate, 4 + gateConfig.releaseDuration).armed, true);
    assert.equal(swing(gate, 5).triggered, true);
  }
});

test('stable release and cooldown are both required; a high edge during cooldown stays consumed', () => {
  const gate = newGate({ cooldown: 2 });
  assert.equal(swing(gate, 0).triggered, true);
  release(gate, 0.1);
  assert.equal(release(gate, 0.1 + gateConfig.releaseDuration).latched, false);
  assert.equal(swing(gate, 0.5).reason, 'cooldown');
  assert.equal(swing(gate, 3).triggered, false);
  release(gate, 4);
  release(gate, 4 + gateConfig.releaseDuration);
  assert.equal(swing(gate, 5).triggered, true);
});

test('duplicate and out-of-order frames cannot count as release time or emit events', () => {
  const gate = newGate();
  assert.equal(swing(gate, 1).triggered, true);
  release(gate, 1.1);
  assert.equal(release(gate, 1.1).reason, 'stale-frame');
  assert.equal(release(gate, 0.9).armed, false);
  assert.equal(gate.releaseStartedAt, 1.1);
  assert.equal(release(gate, 1.1 + gateConfig.releaseDuration).latched, false);
  assert.equal(swing(gate, 2).triggered, true);
  assert.equal(swing(gate, 2).triggered, false);
});

test('suspension requires a new sustained release and preserves cooldown', () => {
  const gate = newGate({ cooldown: 2 });
  assert.equal(swing(gate, 1).triggered, true);
  gate.reset();
  assert.equal(gate.lastSwingTime, 1);
  assert.equal(swing(gate, 1.01).triggered, false);
  release(gate, 1.02);
  release(gate, 1.02 + gateConfig.releaseDuration);
  assert.equal(swing(gate, 1.4).reason, 'cooldown');
  assert.equal(swing(gate, 4).triggered, false);
  release(gate, 4.1);
  release(gate, 4.1 + gateConfig.releaseDuration);
  assert.equal(swing(gate, 5).triggered, true);
});

test('controller sends captured timing to the common hit function without pose-based position', () => {
  const events = [];
  const engine = { time: 0.35, pitch: { id: 'captured-pitch', arrivalTime: 0.3 }, swing(event) { events.push(event); return event; } };
  const controller = new MotionController({ ai: gateConfig }, engine);
  const event = controller.process({ pose: null, swing: 0.95 }, { frameTime: 0.3, pitchId: engine.pitch.id });
  assert.equal('aim' in event, false);
  assert.equal(event.pitchId, engine.pitch.id);
  assert.equal(event.frameTime, 0.3);
  assert.equal(event.resultTime, 0.35);
  assert.equal(events.length, 1);
  assert.equal(controller.process({ swing: 0.95 }, { frameTime: 0.4, pitchId: engine.pitch.id }), null);
  controller.reset();
  assert.equal(controller.process({ swing: 0.95 }, { frameTime: 0.5, pitchId: engine.pitch.id }), null);
});
