import test from 'node:test';
import assert from 'node:assert/strict';
import { inputLayout, originalPoint } from '../src/ai/preprocessing.js';
import { DiagnosticLogger } from '../src/ai/diagnostics.js';

for (const fit of ['contain', 'cover', 'stretch']) {
  for (const mirror of [false, true]) {
    test(`${fit} / mirror=${mirror}: model coordinates map back to original full camera coordinates`, () => {
      const layout = inputLayout(640, 480, 400, fit);
      for (const expected of [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.5 }, { x: 0.8, y: 0.9 }]) {
        const point = { x: layout.x + expected.x * layout.width, y: layout.y + expected.y * layout.height };
        if (mirror) point.x = layout.size - point.x;
        const actual = originalPoint(point, layout, mirror);
        assert.ok(Math.abs(actual.x - expected.x) < 1e-9);
        assert.ok(Math.abs(actual.y - expected.y) < 1e-9);
      }
    });
  }
}

test('default contain includes the full camera frame; cover explicitly crops edges', () => {
  const contain = inputLayout(1280, 720, 400, 'contain');
  assert.equal(contain.x, 0);
  assert.ok(contain.y > 0);
  assert.equal(contain.width, 400);
  const cover = inputLayout(1280, 720, 400, 'cover');
  assert.ok(cover.x < 0);
  assert.equal(cover.height, 400);
  assert.throws(() => inputLayout(0, 480, 400), /dimensions/);
});

test('console diagnostics show probabilities, timing and gate reasons without images or keypoint positions', () => {
  const calls = [];
  const original = console.info;
  console.info = (...args) => calls.push(args);
  try {
    const log = new DiagnosticLogger({ enabled: true, intervalMs: 0, tag: 'test' });
    log.sample({ swing: .91, nonSwing: .09, pose: { keypoints: [{ part: 'leftWrist', score: .2, position: { x: .1234567, y: .7654321 } }] }, diagnostics: { inferenceMs: 325 } }, { gateReason: 'triggered', eventEmitted: true });
    log.event({ hitAccepted: false, hitReason: 'stale-aim' });
    assert.equal(calls[0][1].swing, .91);
    assert.equal(calls[0][1].inferenceMs, 325);
    assert.equal(calls[0][1].upperBodyConfidence.leftWrist, .2);
    assert.equal(calls[1][1].hitReason, 'stale-aim');
    assert.ok(!JSON.stringify(calls).includes('.1234567'));
    new DiagnosticLogger({ enabled: false }).event({ ignored: true });
    assert.equal(calls.length, 2);
  } finally { console.info = original; }
});
