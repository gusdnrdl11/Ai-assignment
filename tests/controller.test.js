import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GameEngine } from '../src/game/engine.js';
import { MotionController } from '../src/input/controller.js';

const config = JSON.parse(await readFile(new URL('../public/config/game.json', import.meta.url), 'utf8'));

function pose(dx = 0, dy = 0) {
  return { keypoints: [
    ['leftShoulder', 0.4, 0.3], ['rightShoulder', 0.6, 0.3],
    ['leftWrist', 0.45, 0.55], ['rightWrist', 0.55, 0.55],
  ].map(([part, x, y]) => ({ part, score: 0.99, position: { x: x + dx, y: y + dy } })) };
}

function fixture() {
  // 0.5 selects slider and center zone; no timing or tolerance settings change.
  const engine = new GameEngine(config.game, { random: () => 0.5 });
  const motion = new MotionController(config, engine);
  const received = [];
  const swing = engine.swing.bind(engine);
  engine.swing = event => { received.push(event); return swing(event); };
  engine.requestStart();
  engine.setReady(true);
  engine.tick(config.game.firstDelay + config.game.windupDuration);
  const advance = time => engine.tick(time - engine.time);
  const deliver = (frameTime, { active = false, coordinates = pose(), latency = 0, probabilities } = {}) => {
    advance(frameTime);
    const frame = { frameTime, pitchId: engine.pitch?.id, inputEpoch: engine.inputEpoch };
    engine.tick(latency);
    return motion.process({ pose: coordinates, swing: active ? 0.97 : 0.03, nonSwing: active ? 0.03 : 0.97, ...probabilities }, frame);
  };
  return { engine, motion, received, advance, deliver, arrival: engine.pitch.arrivalTime };
}

test('T-04/T-10 controller preserves pre-swing aim and uses captured time despite inference latency', () => {
  const { engine, motion, received, deliver, arrival } = fixture();
  deliver(arrival - 0.16);
  deliver(arrival - 0.08);
  const before = motion.aim.snapshot();
  const result = deliver(arrival, { active: true, coordinates: pose(0.18, -0.25), latency: 0.12 });
  assert.equal(result.accepted, true);
  assert.equal(result.perfect, true);
  assert.equal(engine.pitch.status, 'HIT');
  assert.equal(received.length, 1);
  assert.deepEqual(received[0].aim, before);
  assert.deepEqual(motion.aim.snapshot(), before);
  assert.equal(received[0].pitchId, engine.pitch.id);
  assert.equal(received[0].inputEpoch, engine.inputEpoch);
  assert.equal(result.frameTime, arrival);
  assert.ok(Math.abs(result.resultTime - (arrival + 0.12)) < 1e-10);
  assert.equal(result.timeError, 0);
  assert.equal(motion.lastDiagnostic.eventEmitted, true);
  assert.equal(motion.lastDiagnostic.hitAccepted, true);
  assert.equal(motion.lastDiagnostic.hitReason, 'contact');
  assert.ok(Math.abs(motion.lastDiagnostic.aimAgeMs - 80) < 1e-7);
});

test('T-11 current swing cannot use a calibrated aim older than the configured validity window', () => {
  const { engine, deliver, arrival, received } = fixture();
  deliver(arrival - config.game.aimMaxAge - 0.18);
  deliver(arrival - config.game.aimMaxAge - 0.1);
  const result = deliver(arrival, { active: true });
  assert.equal(received.length, 1);
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'stale-aim');
  assert.equal(engine.pitch.status, 'PENDING');
});

test('a confident swing with a hidden current wrist uses fresh pre-swing aim', () => {
  const { engine, motion, deliver, arrival, received } = fixture();
  deliver(arrival - 0.16);
  deliver(arrival - 0.08);
  const before = motion.aim.snapshot();
  const hiddenWrist = pose();
  hiddenWrist.keypoints.find(point => point.part === 'rightWrist').score = 0.1;
  assert.equal(deliver(arrival, { active: true, coordinates: hiddenWrist }).accepted, true);
  assert.equal(received.length, 1);
  assert.deepEqual(motion.aim.snapshot(), before);
  assert.equal(engine.pitch.status, 'HIT');
  assert.equal(motion.lastDiagnostic.classifierValid, true);
  assert.equal(motion.lastDiagnostic.upperBodyTracked, false);
  assert.equal(motion.lastDiagnostic.aimUpdated, false);
  assert.equal(motion.lastDiagnostic.gateReason, 'triggered');
});

test('initial confident swing emits an event but missing pre-swing aim cannot hit', () => {
  const { engine, motion, deliver, arrival, received } = fixture();
  const outcome = deliver(arrival, { active: true });
  assert.equal(received.length, 1);
  assert.equal(outcome.accepted, false);
  assert.equal(outcome.reason, 'invalid-aim');
  assert.equal(engine.pitch.status, 'PENDING');
  assert.equal(motion.aim.reference, null);
  assert.equal(motion.lastDiagnostic.eventEmitted, true);
  assert.equal(motion.lastDiagnostic.aimAgeMs, null);
  assert.equal(motion.lastDiagnostic.hitReason, 'invalid-aim');
});

test('uncertain classifier scores update valid upper-body aim without lower-body joints', () => {
  const { motion, deliver, arrival } = fixture();
  const probabilities = { swing: 0.6, nonSwing: 0.4 };
  deliver(arrival - 0.16, { probabilities });
  assert.notEqual(motion.aim.reference, null);
  assert.equal(motion.lastDiagnostic.upperBodyTracked, true);
  assert.equal(motion.lastDiagnostic.aimUpdated, true);
  const before = motion.aim.snapshot();
  deliver(arrival - 0.08, { probabilities, coordinates: pose(-0.04) });
  assert.ok(motion.aim.snapshot().x > before.x);
  assert.equal(motion.aim.snapshot().time, arrival - 0.08);
  assert.equal(motion.lastDiagnostic.aimAgeMs, 0);
});

test('tracking loss cannot refresh expired aim even when classifier confidence remains valid', () => {
  const { engine, motion, deliver, arrival, received } = fixture();
  deliver(arrival - config.game.aimMaxAge - 0.1);
  const before = motion.aim.snapshot();
  const hiddenWrist = pose();
  hiddenWrist.keypoints.find(point => point.part === 'rightWrist').score = 0.1;
  deliver(arrival - 0.08, { coordinates: hiddenWrist });
  assert.equal(motion.lastDiagnostic.aimUpdated, false);
  const outcome = deliver(arrival, { active: true, coordinates: hiddenWrist });
  assert.equal(received.length, 1);
  assert.equal(outcome.reason, 'stale-aim');
  assert.deepEqual(motion.aim.snapshot(), before);
  assert.equal(engine.pitch.status, 'PENDING');
});

test('missing classifier output cannot calibrate aim or release a held swing', () => {
  const { motion, deliver, arrival, received } = fixture();
  deliver(arrival - 0.16);
  deliver(arrival - 0.08);
  deliver(arrival, { active: true });
  const before = motion.aim.snapshot();
  deliver(arrival + 0.08, { probabilities: { swing: 0, nonSwing: 0 }, coordinates: pose(-0.1) });
  deliver(arrival + 0.16, { probabilities: { swing: 0, nonSwing: 0 }, coordinates: pose(-0.1) });
  assert.equal(motion.lastDiagnostic.classifierValid, false);
  assert.equal(motion.lastDiagnostic.gateReason, 'invalid-classifier');
  assert.deepEqual(motion.aim.snapshot(), before);
  assert.equal(motion.gate.latched, true);
  deliver(arrival + 0.4, { active: true });
  assert.equal(received.length, 1);
});

test('T-08 held swing cannot hit the same pitch twice or become a new event on the next pitch', () => {
  const { engine, deliver, arrival, received, advance, motion } = fixture();
  deliver(arrival - 0.16);
  deliver(arrival - 0.08);
  assert.equal(deliver(arrival, { active: true }).accepted, true);
  const original = engine.pitch.id;
  for (const elapsed of [0.08, 0.16, 0.24, 0.4]) deliver(arrival + elapsed, { active: true });
  assert.equal(received.length, 1);
  advance(engine.phaseEnd + config.game.recoveryDuration + config.game.nextDelay + config.game.windupDuration);
  assert.notEqual(engine.pitch.id, original);
  assert.equal(engine.state, 'PITCHING');
  const frameTime = engine.pitch.arrivalTime;
  advance(frameTime);
  assert.equal(motion.process({ pose: pose(), swing: 0.98, nonSwing: 0.02 }, { frameTime, pitchId: engine.pitch.id }), null);
  assert.equal(received.length, 1);
  assert.equal(engine.pitch.status, 'PENDING');
});

test('T-12 old swing and non-swing results cannot change input state after the game reaches a different pitch', () => {
  const { engine, motion, deliver, arrival, received, advance } = fixture();
  deliver(arrival - 0.16);
  deliver(arrival - 0.08);
  const captured = { frameTime: arrival, pitchId: engine.pitch.id };
  advance(arrival + config.game.hitWindow + config.game.inferenceGrace + 0.01);
  advance(engine.phaseEnd + config.game.recoveryDuration + config.game.nextDelay + config.game.windupDuration);
  assert.notEqual(engine.pitch.id, captured.pitchId);
  const beforeAim = motion.aim.snapshot();
  const beforeReference = { ...motion.aim.reference };
  const beforeGate = { ...motion.gate };
  for (const active of [false, true]) {
    const result = motion.process({ pose: pose(0.1, -0.1), swing: active ? 0.98 : 0.02, nonSwing: active ? 0.02 : 0.98 }, captured);
    assert.equal(result, null);
    assert.deepEqual(motion.aim.snapshot(), beforeAim);
    assert.deepEqual(motion.aim.reference, beforeReference);
    assert.deepEqual({ ...motion.gate }, beforeGate);
    assert.equal(motion.lastDiagnostic.dropReason, 'wrong-pitch');
  }
  assert.equal(received.length, 0);
  assert.equal(engine.pitch.status, 'PENDING');
  const nextArrival = engine.pitch.arrivalTime;
  deliver(nextArrival - 0.08);
  assert.equal(deliver(nextArrival, { active: true }).accepted, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].pitchId, engine.pitch.id);
});

test('paused and previous-epoch results cannot mutate aim or gate, and held swing stays blocked after resume', () => {
  const { engine, motion, deliver, arrival, advance, received } = fixture();
  deliver(arrival - 0.16);
  const captured = { frameTime: arrival - 0.08, pitchId: engine.pitch.id, inputEpoch: engine.inputEpoch };
  advance(captured.frameTime);
  engine.pause();
  motion.reset();
  const beforeAim = motion.aim.snapshot();
  const beforeGate = { ...motion.gate };
  const prediction = { pose: pose(-0.1), swing: 0.03, nonSwing: 0.97 };
  motion.process(prediction, { ...captured, inputEpoch: engine.inputEpoch });
  assert.equal(motion.lastDiagnostic.dropReason, 'paused');
  assert.deepEqual(motion.aim.snapshot(), beforeAim);
  assert.deepEqual({ ...motion.gate }, beforeGate);
  engine.resume();
  advance(arrival);
  for (const active of [false, true]) {
    motion.process({ ...prediction, swing: active ? 0.97 : 0.03, nonSwing: active ? 0.03 : 0.97 }, captured);
    assert.equal(motion.lastDiagnostic.dropReason, 'stale-epoch');
    assert.deepEqual(motion.aim.snapshot(), beforeAim);
    assert.deepEqual({ ...motion.gate }, beforeGate);
  }
  motion.process(prediction, { ...captured, inputEpoch: engine.inputEpoch });
  assert.equal(motion.lastDiagnostic.dropReason, 'pre-pause-frame');
  assert.deepEqual({ ...motion.gate }, beforeGate);
  assert.equal(deliver(arrival, { active: true }), null);
  assert.equal(motion.lastDiagnostic.gateReason, 'held-swing');
  deliver(arrival + 0.02);
  deliver(arrival + 0.04);
  assert.equal(deliver(arrival + 0.06, { active: true }).accepted, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].inputEpoch, engine.inputEpoch);
});

test('matching frames without a pitch still calibrate aim before the first pitch', () => {
  const engine = new GameEngine(config.game);
  const motion = new MotionController(config, engine);
  engine.requestStart();
  engine.setReady(true);
  for (const time of [0.1, 0.2]) {
    engine.tick(time - engine.time);
    motion.process({ pose: pose(), swing: 0.02, nonSwing: 0.98 }, { frameTime: engine.time, pitchId: engine.pitch?.id });
  }
  assert.equal(engine.pitch, null);
  assert.equal(motion.gate.armed, true);
  assert.notEqual(motion.aim.reference, null);
  assert.equal(motion.aim.snapshot().time, 0.2);
});
