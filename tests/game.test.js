import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine } from '../src/game/engine.js';
import { HIT_PLANE, PITCH_TYPES, hitPosition, logicalToWorld, pitchPosition, worldToLogical, zoneCenter } from '../src/game/trajectory.js';

const near = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) <= epsilon, `${a} differs from ${b}`);

function makeEngine({ type = 'fastball', zone = 5, config = {}, releasePosition } = {}) {
  let draw = 0;
  const samples = [(PITCH_TYPES.indexOf(type) + 0.1) / 4, (zone - 1 + 0.1) / 9];
  return new GameEngine(config, { random: () => samples[draw++ % samples.length], releasePosition });
}

function launch(options = {}) {
  const engine = makeEngine(options);
  engine.requestStart();
  engine.setReady(true);
  engine.tick(engine.config.firstDelay + engine.config.windupDuration);
  assert.equal(engine.state, 'PITCHING');
  return engine;
}

function advanceTo(engine, time) {
  assert.ok(time >= engine.time - 1e-8);
  engine.tick(Math.max(0, time - engine.time));
}

function eventAt(engine, frameTime, overrides = {}) {
  const point = worldToLogical(pitchPosition(engine.pitch, frameTime));
  return {
    id: 'swing-1', pitchId: engine.pitch.id, frameTime, resultTime: engine.time,
    aim: { ...point, time: frameTime - 0.02 }, ...overrides,
  };
}

test('T-01 queues an early start until every required resource is ready, and starts once', () => {
  const engine = makeEngine();
  assert.equal(engine.state, 'LOADING');
  engine.requestStart();
  engine.tick(100);
  assert.equal(engine.time, 0);
  assert.equal(engine.pitch, null);
  engine.setReady(true);
  assert.equal(engine.state, 'IDLE');
  const deadline = engine.phaseEnd;
  assert.equal(engine.requestStart(), false);
  assert.equal(engine.setReady(true), false);
  assert.equal(engine.phaseEnd, deadline);
  engine.tick(0.99);
  assert.equal(engine.pitch, null);
  engine.tick(0.01);
  assert.equal(engine.state, 'WINDUP');
  assert.equal(engine.pitch.id, 1);
});

test('resource readiness without a start request remains waiting', () => {
  const engine = makeEngine();
  engine.setReady(true);
  engine.tick(100);
  assert.equal(engine.state, 'WAITING');
  assert.equal(engine.time, 0);
  assert.equal(engine.pitch, null);
});

for (const type of PITCH_TYPES) {
  for (let zone = 1; zone <= 9; zone += 1) {
    test(`T-02 ${type} arrives at the center of zone ${zone}`, () => {
      const engine = launch({ type, zone });
      const pitch = engine.pitch;
      assert.equal(pitch.type, type);
      assert.equal(pitch.targetZoneId, zone);
      assert.deepEqual(pitch.target, zoneCenter(zone));
      assert.deepEqual(pitchPosition(pitch, pitch.startTime), pitch.release);
      const actual = pitchPosition(pitch, pitch.arrivalTime);
      const expected = logicalToWorld(zoneCenter(zone));
      for (const axis of ['x', 'y', 'z']) near(actual[axis], expected[axis]);
      const logical = worldToLogical(actual);
      assert.ok(logical.x > 0 && logical.x < 1 && logical.y > 0 && logical.y < 1);
    });
  }
}

test('square logical plane is invertible at corners and continuous boundaries', () => {
  assert.equal(HIT_PLANE.size, 3);
  for (const x of [0, 0.1, 1 / 3, 0.5, 2 / 3, 0.9, 1]) {
    for (const y of [0, 1 / 3, 0.5, 1]) {
      const actual = worldToLogical(logicalToWorld({ x, y }));
      near(actual.x, x);
      near(actual.y, y);
    }
  }
  assert.throws(() => zoneCenter(0), RangeError);
  assert.throws(() => zoneCenter(10), RangeError);
  assert.throws(() => zoneCenter(1.5), RangeError);
});

test('ball releases at the actual NPC hand exactly at the release phase boundary', () => {
  const calls = [];
  const position = { x: 0.72, y: 2.3, z: -16.4 };
  const engine = launch({ releasePosition: frame => { calls.push(frame); return position; } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].time, engine.pitch.startTime);
  assert.equal(calls[0].pitch.id, engine.pitch.id);
  assert.deepEqual(engine.ballPosition(), position);
  position.x = 200;
  assert.equal(engine.pitch.release.x, 0.72);
});

test('pitch curves differ visually while preserving start and destination', () => {
  const points = PITCH_TYPES.map(type => {
    const engine = launch({ type });
    return pitchPosition(engine.pitch, (engine.pitch.startTime + engine.pitch.arrivalTime) / 2);
  });
  assert.ok(points[1].y > points[0].y);
  assert.ok(points[2].x > points[0].x);
  assert.ok(points[3].y > points[0].y);
  assert.equal(new Set(PITCH_TYPES.map(type => launch({ type }).config.pitchDurations[type])).size, 4);
});

test('T-04 valid position and timing create one hit, outbound toward the outfield', () => {
  const engine = launch();
  advanceTo(engine, engine.pitch.arrivalTime);
  const event = eventAt(engine, engine.time);
  const outcome = engine.swing(event);
  assert.equal(outcome.accepted, true);
  assert.equal(outcome.perfect, true);
  assert.equal(engine.pitch.status, 'HIT');
  assert.equal(engine.state, 'HIT');
  const z = engine.ballPosition().z;
  engine.tick(0.1);
  assert.ok(engine.ballPosition().z < z);
  assert.equal(engine.swing({ ...event, id: 'new-id' }).accepted, false);
});

test('T-05 correct timing but distant aim leaves the pitch pending and path unchanged', () => {
  const engine = launch();
  advanceTo(engine, engine.pitch.arrivalTime);
  const original = engine.ballPosition();
  assert.equal(engine.swing(eventAt(engine, engine.time, { aim: { x: 0, y: 0, time: engine.time - 0.02 } })).reason, 'outside-radius');
  assert.equal(engine.state, 'PITCHING');
  assert.equal(engine.pitch.status, 'PENDING');
  assert.deepEqual(engine.ballPosition(), original);
  engine.tick(engine.config.hitWindow + engine.config.inferenceGrace + 0.001);
  assert.equal(engine.state, 'MISS');
  assert.equal(engine.pitch.status, 'MISS');
});

test('T-06 early or late swings never terminate a still-open pitch', () => {
  const early = launch();
  const time = early.pitch.arrivalTime - early.config.hitWindow - 0.01;
  advanceTo(early, time);
  assert.equal(early.swing(eventAt(early, time)).reason, 'outside-window');
  assert.equal(early.pitch.status, 'PENDING');
  const late = launch();
  advanceTo(late, late.pitch.arrivalTime + late.config.hitWindow + 0.01);
  assert.equal(late.swing(eventAt(late, late.time)).reason, 'outside-window');
  assert.equal(late.pitch.status, 'PENDING');
});

test('T-07 a new rearmed swing can succeed after an earlier invalid swing on the same ball', () => {
  const engine = launch();
  const tooEarly = engine.pitch.arrivalTime - 0.2;
  advanceTo(engine, tooEarly);
  assert.equal(engine.swing(eventAt(engine, tooEarly)).accepted, false);
  const id = engine.pitch.id;
  advanceTo(engine, engine.pitch.arrivalTime);
  const outcome = engine.swing(eventAt(engine, engine.time, { id: 'swing-after-rearm' }));
  assert.equal(outcome.accepted, true);
  assert.equal(engine.pitch.id, id);
});

test('T-08 repeated event ids are consumed even if the first attempt was invalid', () => {
  const engine = launch();
  const early = engine.pitch.arrivalTime - 0.2;
  advanceTo(engine, early);
  assert.equal(engine.swing(eventAt(engine, early)).accepted, false);
  advanceTo(engine, engine.pitch.arrivalTime);
  assert.equal(engine.swing(eventAt(engine, engine.time)).reason, 'duplicate-swing');
  assert.equal(engine.pitch.status, 'PENDING');
});

test('T-09 collision across a cell boundary uses distance rather than cell ids', () => {
  const engine = launch({ zone: 4 });
  advanceTo(engine, engine.pitch.arrivalTime);
  // Move the test pitch slightly next to the first vertical boundary.
  engine.pitch.target.x = 1 / 3 - 0.01;
  const outcome = engine.swing(eventAt(engine, engine.time, { aim: { x: 1 / 3 + 0.01, y: 0.5, time: engine.time - 0.02 } }));
  assert.equal(outcome.accepted, true);
  near(outcome.distance, 0.02);
});

test('T-10 only the supplied last non-swing aim is used; no current wrist pose is read', () => {
  const engine = launch();
  advanceTo(engine, engine.pitch.arrivalTime);
  const event = eventAt(engine, engine.time);
  event.currentPose = { wrists: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
  const outcome = engine.swing(event);
  assert.equal(outcome.accepted, true);
  near(outcome.distance, 0);
});

test('T-11 a visually retained but expired aim cannot hit, and pitching continues', () => {
  const engine = launch();
  advanceTo(engine, engine.pitch.arrivalTime);
  assert.equal(engine.swing(eventAt(engine, engine.time, { aim: { x: 0.5, y: 0.5, time: engine.time - 0.251 } })).reason, 'stale-aim');
  assert.equal(engine.pitch.status, 'PENDING');
  engine.tick(0.36);
  assert.equal(engine.pitch.status, 'MISS');
});

test('T-12 delayed inference uses captured frame time within the bounded grace interval', () => {
  const engine = launch();
  const frameTime = engine.pitch.arrivalTime + 0.14;
  advanceTo(engine, engine.pitch.arrivalTime + 0.30);
  const outcome = engine.swing(eventAt(engine, frameTime));
  assert.equal(outcome.accepted, true);
  near(outcome.timeError, 0.14);
  assert.equal(outcome.perfect, false);
});

test('T-12 the final allowed inference instant is accepted; final MISS follows after it', () => {
  const engine = launch();
  const frameTime = engine.pitch.arrivalTime + engine.config.hitWindow;
  const deadline = frameTime + engine.config.inferenceGrace;
  advanceTo(engine, deadline);
  assert.equal(engine.state, 'PITCHING');
  assert.equal(engine.swing(eventAt(engine, frameTime)).accepted, true);
  const missed = launch();
  advanceTo(missed, missed.pitch.arrivalTime + missed.config.hitWindow + missed.config.inferenceGrace);
  assert.equal(missed.pitch.status, 'PENDING');
  missed.tick(0.000001);
  assert.equal(missed.pitch.status, 'MISS');
});

test('T-12 stale events and results beyond grace cannot apply to a new ball', () => {
  const engine = launch();
  const oldPitchId = engine.pitch.id;
  const arrival = engine.pitch.arrivalTime;
  const event = eventAt(engine, arrival, { resultTime: arrival + 0.36 });
  advanceTo(engine, arrival + 0.36);
  assert.equal(engine.swing(event).accepted, false);
  while (engine.pitch?.id === oldPitchId || engine.state !== 'PITCHING') engine.tick(0.1);
  assert.notEqual(engine.pitch.id, oldPitchId);
  assert.equal(engine.swing({ ...event, id: 'delayed-old-event', resultTime: engine.time }).reason, 'wrong-pitch');
  assert.equal(engine.pitch.status, 'PENDING');
});

test('T-14 pause freezes game state, ball, NPC phase and timing; old in-flight results are discarded', () => {
  const engine = launch();
  advanceTo(engine, engine.pitch.arrivalTime - 0.05);
  const oldFrame = eventAt(engine, engine.time);
  const position = engine.ballPosition();
  const phaseStart = engine.phaseStart;
  const phaseEnd = engine.phaseEnd;
  const time = engine.time;
  engine.pause('user');
  engine.tick(60);
  assert.equal(engine.time, time);
  assert.deepEqual(engine.ballPosition(), position);
  assert.equal(engine.phaseStart, phaseStart);
  assert.equal(engine.phaseEnd, phaseEnd);
  assert.equal(engine.state, 'PAUSED');
  assert.equal(engine.resume(), true);
  engine.tick(0.01);
  assert.equal(engine.swing({ ...oldFrame, resultTime: engine.time }).reason, 'pre-pause-frame');
  const valid = eventAt(engine, engine.time, { id: 'fresh-frame', aim: { x: 0.5, y: 0.5, time: engine.time } });
  assert.equal(engine.swing(valid).accepted, true);
});

test('resource disconnect pauses and resume waits for readiness', () => {
  const engine = launch();
  engine.setReady(false);
  assert.equal(engine.state, 'PAUSED');
  assert.equal(engine.resume(), false);
  engine.setReady(true);
  assert.equal(engine.state, 'PAUSED');
  assert.equal(engine.resume(), true);
  assert.equal(engine.state, 'PITCHING');
});

test('T-16 perfect and regular contact have different outbound heights and distance', () => {
  const perfect = launch();
  advanceTo(perfect, perfect.pitch.arrivalTime);
  assert.equal(perfect.swing(eventAt(perfect, perfect.time)).perfect, true);
  const regular = launch();
  advanceTo(regular, regular.pitch.arrivalTime);
  const result = regular.swing(eventAt(regular, regular.time, { aim: { x: 0.6, y: 0.5, time: regular.time - 0.02 } }));
  assert.equal(result.accepted, true);
  assert.equal(result.perfect, false);
  const high = hitPosition(perfect.pitch.hit, perfect.pitch.hit.time + 1.5);
  const low = hitPosition(regular.pitch.hit, regular.pitch.hit.time + 1.5);
  assert.ok(high.y > 8);
  assert.ok(high.y > low.y);
  assert.ok(high.z < low.z);
});

test('T-17 thousands of automatic pitches retain one ball and bounded event history', () => {
  const engine = launch();
  for (let cycle = 0; cycle < 1500; cycle += 1) {
    assert.equal(engine.state, 'PITCHING');
    assert.equal(engine.pitch.id, cycle + 1);
    const arrival = engine.pitch.arrivalTime;
    advanceTo(engine, arrival + engine.config.hitWindow + engine.config.inferenceGrace + 0.01);
    assert.equal(engine.state, 'MISS');
    advanceTo(engine, engine.phaseEnd);
    assert.equal(engine.state, 'RECOVERY');
    assert.equal(engine.pitch, null);
    advanceTo(engine, engine.phaseEnd);
    advanceTo(engine, engine.phaseEnd);
    assert.equal(engine.state, 'WINDUP');
    advanceTo(engine, engine.phaseEnd);
    assert.ok(engine.consumedSwingIds.size <= 256);
  }
});

test('elapsed game time produces the same state at different render frame rates', () => {
  const coarse = launch({ type: 'curve', zone: 3 });
  const fine = launch({ type: 'curve', zone: 3 });
  coarse.tick(17.37);
  for (let i = 0; i < 1737; i += 1) fine.tick(0.01);
  assert.equal(coarse.state, fine.state);
  assert.equal(coarse.pitch?.id, fine.pitch?.id);
  assert.equal(coarse.nextPitchId, fine.nextPitchId);
  near(coarse.time, fine.time);
  near(coarse.phaseStart, fine.phaseStart);
  const a = coarse.ballPosition();
  const b = fine.ballPosition();
  if (a) for (const axis of ['x', 'y', 'z']) near(a[axis], b[axis]);
  else assert.equal(b, null);
});

test('invalid game settings and invalid NPC release cannot generate a playable pitch', () => {
  assert.throws(() => new GameEngine({ pitchDurations: { curve: Infinity } }), RangeError);
  assert.throws(() => new GameEngine({ perfectRadius: 1 }), RangeError);
  assert.throws(() => new GameEngine({ windupDuration: 0 }), RangeError);
  assert.throws(() => launch({ releasePosition: () => ({ x: 0, y: 1, z: 1 }) }), RangeError);
});
