import { test, expect } from '@playwright/test';

test('actual pitch history marks the crossing, freezes on pause, fades and reuses its graphics', async ({ page }) => {
  await page.goto('/?dev=1');
  await expect(page.locator('#status-overlay')).toBeHidden();
  const result = await page.evaluate(async () => {
    const { GameEngine } = await import('/src/game/engine.js');
    const { pitchPosition } = await import('/src/game/trajectory.js');
    const { scene, config } = window.__swingDev;
    const engine = new GameEngine(config.game, { random: () => 0, releasePosition: () => ({ x: 0.5, y: 2.1, z: -17 }) });
    engine.requestStart();
    engine.setReady(true);
    engine.tick(config.game.firstDelay + config.game.windupDuration + 0.15);
    scene.update(engine);
    const { history } = scene;
    const resources = { geometry: history.trail.geometry.uuid, marker: history.marker.uuid, geometries: scene.geometries.size, materials: scene.materials.size, children: scene.scene.children.length };
    const index = history.count - 1;
    const sampled = Array.from(history.positions.slice(index * 3, index * 3 + 3));
    const expectedSample = pitchPosition(engine.pitch, history.times[index]);
    engine.tick(engine.pitch.arrivalTime - engine.time + 0.017);
    scene.update(engine);
    const expectedArrival = pitchPosition(engine.pitch, engine.pitch.arrivalTime);
    const arrival = { visible: history.marker.visible, kind: history.markerKind, position: history.marker.position.toArray(), status: engine.pitch.status, count: history.count };

    engine.pause();
    const paused = { count: history.count, time: engine.time, opacity: history.marker.material.opacity, positions: Array.from(history.positions) };
    engine.tick(1);
    scene.update(engine);
    const stillPaused = { count: history.count, time: engine.time, opacity: history.marker.material.opacity, positions: Array.from(history.positions) };

    // Let the completed pitch's retained graphics age without a new pitch
    // replacing them. The renderer uses only game time for this transition.
    const markerTime = history.markerTime;
    const completed = { state: 'RECOVERY', phaseStart: markerTime, phaseEnd: Infinity, pitch: null, ballPosition: () => null };
    scene.update({ ...completed, time: markerTime + config.render.history.duration - config.render.history.fadeDuration / 2 });
    const fadingOpacity = history.marker.material.opacity;
    scene.update({ ...completed, time: markerTime + config.render.history.duration + 0.01 });
    const faded = { visible: history.marker.visible, count: history.count, trailVisible: history.trail.visible };

    engine.resume();
    for (let index = 0; index < 60; index++) {
      engine.tick(Math.max(0, engine.phaseEnd - engine.time) + 0.001);
      scene.update(engine);
      if (history.count > history.capacity) throw new Error('History exceeded its fixed capacity');
    }
    const after = { geometry: history.trail.geometry.uuid, marker: history.marker.uuid, geometries: scene.geometries.size, materials: scene.materials.size, children: scene.scene.children.length };
    return { sampled, expectedSample, arrival, expectedArrival, paused, stillPaused, fadingOpacity, opacity: config.render.history.opacity, faded, resources, after, capacity: history.capacity };
  });
  expect(result.sampled[0]).toBeCloseTo(result.expectedSample.x, 5);
  expect(result.sampled[1]).toBeCloseTo(result.expectedSample.y, 5);
  expect(result.sampled[2]).toBeCloseTo(result.expectedSample.z, 5);
  expect(result.arrival.visible).toBe(true);
  expect(result.arrival.kind).toBe('arrival');
  expect(result.arrival.position).toEqual([result.expectedArrival.x, result.expectedArrival.y, result.expectedArrival.z]);
  expect(result.arrival.status).toBe('PENDING');
  expect(result.arrival.count).toBeGreaterThan(1);
  expect(result.arrival.count).toBeLessThanOrEqual(result.capacity);
  expect(result.stillPaused).toEqual(result.paused);
  expect(result.fadingOpacity).toBeCloseTo(result.opacity / 2, 5);
  expect(result.faded).toEqual({ visible: false, count: 0, trailVisible: false });
  expect(result.after).toEqual(result.resources);
});

test('delayed accepted swing marks the visible contact without rewinding the ball and animates once', async ({ page }) => {
  await page.goto('/?dev=1');
  await expect(page.locator('#status-overlay')).toBeHidden();
  const result = await page.evaluate(async () => {
    const { GameEngine } = await import('/src/game/engine.js');
    const { scene, config } = window.__swingDev;
    const engine = new GameEngine(config.game, { random: () => 0, releasePosition: () => ({ x: 0.5, y: 2.1, z: -17 }) });
    engine.nextPitchId = 1000;
    engine.requestStart();
    engine.setReady(true);
    engine.tick(config.game.firstDelay + config.game.windupDuration);
    engine.tick(engine.pitch.arrivalTime - engine.time + 0.15);
    scene.update(engine);
    const noInputAngle = scene.bat.rotation.z;
    const before = engine.ballPosition();
    const frameTime = engine.pitch.arrivalTime - 0.1;
    const event = { id: 'history-delayed', pitchId: engine.pitch.id, frameTime, resultTime: engine.time, inputEpoch: engine.inputEpoch, aim: { ...engine.pitch.target, time: frameTime } };
    const outcome = engine.swing(event);
    scene.update(engine);
    const marker = { kind: scene.history.markerKind, position: scene.history.marker.position.toArray(), time: scene.history.markerTime };
    const contactBall = scene.ball.position.toArray();
    engine.tick(config.render.swingDuration / 2);
    scene.update(engine);
    const duringAngle = scene.bat.rotation.z;
    const duplicate = engine.swing(event);
    const lastSwingTime = engine.lastSwingTime;
    engine.tick(config.render.swingDuration);
    scene.update(engine);
    return { outcome, before, marker, contactBall, resultTime: event.resultTime, noInputAngle, duringAngle, endAngle: scene.bat.rotation.z, duplicate, lastSwingTime };
  });
  expect(result.outcome.accepted).toBe(true);
  expect(result.marker.kind).toBe('contact');
  expect(result.marker.position).toEqual([result.before.x, result.before.y, result.before.z]);
  expect(result.contactBall).toEqual(result.marker.position);
  expect(result.marker.time).toBe(result.resultTime);
  expect(result.noInputAngle).toBeCloseTo(-0.7);
  expect(result.duringAngle).not.toBeCloseTo(result.noInputAngle);
  expect(result.endAngle).toBeCloseTo(result.noInputAngle);
  expect(result.duplicate.accepted).toBe(false);
  expect(result.lastSwingTime).toBe(result.resultTime);
});
