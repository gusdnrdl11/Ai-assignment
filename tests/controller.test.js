import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GameEngine } from '../src/game/engine.js';
import { MotionController } from '../src/input/controller.js';

const config = JSON.parse(await readFile(new URL('../public/config/game.json', import.meta.url), 'utf8'));

function fixture() {
  const engine = new GameEngine(config.game, { random: () => 0.5 });
  const motion = new MotionController(config, engine);
  const received = [];
  const swing = engine.swing.bind(engine);
  engine.swing = event => { received.push(event); return swing(event); };
  engine.requestStart();
  engine.setReady(true);
  engine.tick(config.game.firstDelay + config.game.windupDuration);
  const advance = time => engine.tick(time - engine.time);
  const deliver = (frameTime, { active = false, latency = 0, probabilities, pose = null } = {}) => {
    advance(frameTime);
    const frame = { frameTime, pitchId: engine.pitch?.id, inputEpoch: engine.inputEpoch };
    engine.tick(latency);
    return motion.process({ pose, swing: active ? 0.97 : 0.03, nonSwing: active ? 0.03 : 0.97, ...probabilities }, frame);
  };
  return { engine, motion, received, advance, deliver, arrival: engine.pitch.arrivalTime };
}

test('a first confident Swing hits without waiting posture, pose joints or manual aim', () => {
  const { engine, motion, received, deliver, arrival } = fixture();
  const result = deliver(arrival, { active: true });
  assert.equal(result.accepted, true);
  assert.equal(result.perfect, true);
  assert.equal(engine.pitch.status, 'HIT');
  assert.equal(received.length, 1);
  assert.equal('aim' in received[0], false);
  assert.equal('aim' in motion, false);
  assert.equal(motion.lastDiagnostic.eventEmitted, true);
  assert.equal(motion.lastDiagnostic.hitAccepted, true);
  assert.equal(motion.lastDiagnostic.hitReason, 'contact');
});

test('captured frame time and pitch ID reach the same hit function without double subtracting latency', () => {
  const { engine, motion, received, deliver, arrival } = fixture();
  const result = deliver(arrival, { active: true, latency: 0.12 });
  assert.equal(result.accepted, true);
  assert.equal(result.perfect, true);
  assert.equal(received[0].pitchId, engine.pitch.id);
  assert.equal(received[0].inputEpoch, engine.inputEpoch);
  assert.equal(result.frameTime, arrival);
  assert.ok(Math.abs(result.resultTime - (arrival + 0.12)) < 1e-10);
  assert.equal(result.timeError, 0);
  assert.equal(motion.lastDiagnostic.frameArrivalDeltaMs, 0);
  assert.ok(Math.abs(motion.lastDiagnostic.resultArrivalDeltaMs - 120) < 1e-7);
});

test('Swing confidence alone controls input; missing or malformed joints cannot block it', () => {
  for (const pose of [null, { keypoints: [] }, { keypoints: [{ part: 'rightWrist', score: 0, position: { x: NaN, y: -100 } }] }]) {
    const { engine, deliver, arrival, received } = fixture();
    const result = deliver(arrival, { active: true, pose, probabilities: { nonSwing: undefined } });
    assert.equal(result.accepted, true);
    assert.equal(received.length, 1);
    assert.equal(engine.pitch.status, 'HIT');
  }
});

test('invalid classifier vectors cannot release a held swing', () => {
  const { motion, deliver, arrival, received } = fixture();
  deliver(arrival, { active: true });
  deliver(arrival + 0.08, { probabilities: { swing: 0, nonSwing: 0 } });
  deliver(arrival + 0.5, { probabilities: { swing: 0, nonSwing: 0 } });
  assert.equal(motion.lastDiagnostic.classifierValid, false);
  assert.equal(motion.lastDiagnostic.gateReason, 'invalid-classifier');
  assert.equal(motion.gate.latched, true);
  deliver(arrival + 0.6, { active: true });
  assert.equal(received.length, 1);
});

test('a held swing cannot hit twice or become a new input on the next pitch', () => {
  const { engine, deliver, arrival, received, advance, motion } = fixture();
  assert.equal(deliver(arrival, { active: true }).accepted, true);
  const original = engine.pitch.id;
  for (const elapsed of [0.08, 0.16, 0.24, 0.5]) deliver(arrival + elapsed, { active: true });
  assert.equal(received.length, 1);
  advance(engine.phaseEnd + config.game.recoveryDuration + config.game.nextDelay + config.game.windupDuration);
  assert.notEqual(engine.pitch.id, original);
  advance(engine.pitch.arrivalTime);
  const frameTime = engine.time;
  assert.equal(motion.process({ swing: 0.98 }, { frameTime, pitchId: engine.pitch.id }), null);
  assert.equal(received.length, 1);
  assert.equal(engine.pitch.status, 'PENDING');
});

test('old-pitch swing and release results cannot mutate the gate', () => {
  const { engine, motion, arrival, received, advance } = fixture();
  const captured = { frameTime: arrival, pitchId: engine.pitch.id };
  advance(arrival + config.game.hitWindow + config.game.inferenceGrace + 0.01);
  advance(engine.phaseEnd + config.game.recoveryDuration + config.game.nextDelay + config.game.windupDuration);
  assert.notEqual(engine.pitch.id, captured.pitchId);
  const beforeGate = { ...motion.gate };
  for (const swing of [0.02, 0.98]) {
    assert.equal(motion.process({ swing }, captured), null);
    assert.deepEqual({ ...motion.gate }, beforeGate);
    assert.equal(motion.lastDiagnostic.dropReason, 'wrong-pitch');
  }
  assert.equal(received.length, 0);
  assert.equal(engine.pitch.status, 'PENDING');
});

test('pause and old epochs discard results; resume needs a sustained low probability before another Swing', () => {
  const { engine, motion, deliver, arrival, advance, received } = fixture();
  const captured = { frameTime: arrival - 0.2, pitchId: engine.pitch.id, inputEpoch: engine.inputEpoch };
  advance(captured.frameTime);
  engine.pause();
  motion.reset();
  const beforeGate = { ...motion.gate };
  motion.process({ swing: 0.03 }, { ...captured, inputEpoch: engine.inputEpoch });
  assert.equal(motion.lastDiagnostic.dropReason, 'paused');
  assert.deepEqual({ ...motion.gate }, beforeGate);
  engine.resume();
  for (const swing of [0.03, 0.97]) {
    motion.process({ swing }, captured);
    assert.equal(motion.lastDiagnostic.dropReason, 'stale-epoch');
    assert.deepEqual({ ...motion.gate }, beforeGate);
  }
  motion.process({ swing: 0.03 }, { ...captured, inputEpoch: engine.inputEpoch });
  assert.equal(motion.lastDiagnostic.dropReason, 'pre-pause-frame');
  assert.equal(deliver(arrival - 0.19, { active: true }), null);
  deliver(arrival - 0.18);
  deliver(arrival - 0.18 + config.ai.releaseDuration);
  const outcome = deliver(arrival - 0.16 + config.ai.releaseDuration, { active: true });
  assert.equal(outcome.accepted, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].inputEpoch, engine.inputEpoch);
});

test('low confidence and absent tracking do not stop automatic pitches or add input', () => {
  const { engine, motion, advance, received } = fixture();
  const firstPitch = engine.pitch.id;
  for (let i = 0; i < 200; i++) {
    advance(engine.time + 0.1);
    motion.process({ pose: null, swing: 0.1 }, { frameTime: engine.time, pitchId: engine.pitch?.id, inputEpoch: engine.inputEpoch });
  }
  assert.equal(received.length, 0);
  assert.ok(engine.nextPitchId > firstPitch + 1);
  assert.notEqual(engine.state, 'PAUSED');
});
