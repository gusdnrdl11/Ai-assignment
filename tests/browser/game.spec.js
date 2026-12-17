import { test, expect } from '@playwright/test';

test('development game renders, aligns the hit plane, automatically aims and pauses without scrolling', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?dev=1');
  await expect(page.locator('#status-overlay')).toBeHidden();
  await expect(page.locator('#stadium canvas')).toBeVisible();
  await expect(page.locator('#dev-label')).toBeVisible();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 960, height: 600 }, { width: 640, height: 480 }]) {
    await page.setViewportSize(viewport);
    await page.waitForFunction(() => window.__swingDev.scene.width === innerWidth && window.__swingDev.scene.height === innerHeight);
    const result = await page.evaluate(() => {
      const bounds = document.querySelector('#strike-zone').getBoundingClientRect();
      const topLeft = window.__swingDev.scene.projectLogical({ x: 0, y: 0 });
      const bottomRight = window.__swingDev.scene.projectLogical({ x: 1, y: 1 });
      return { bounds: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom }, topLeft, bottomRight, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight };
    });
    expect(Math.abs(result.topLeft.x - result.bounds.left)).toBeLessThan(1.5);
    expect(Math.abs(result.topLeft.y - result.bounds.top)).toBeLessThan(1.5);
    expect(Math.abs(result.bottomRight.x - result.bounds.right)).toBeLessThan(1.5);
    expect(Math.abs(result.bottomRight.y - result.bounds.bottom)).toBeLessThan(1.5);
    expect(result.width).toBeLessThanOrEqual(viewport.width);
    expect(result.height).toBeLessThanOrEqual(viewport.height);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const automatic = await page.evaluate(() => {
    const { engine, input, scene } = window.__swingDev;
    while (!engine.pitch?.release || engine.time > engine.pitch.arrivalTime - engine.config.hitWindow) engine.tick(0.1);
    engine.tick(engine.pitch.arrivalTime - engine.config.hitWindow - engine.time);
    // Keep an active, unpaused game at the same instant while moving the mouse.
    // Pausing would also disable the old manual aim and hide a regression.
    window.__originalGameTick = engine.tick;
    engine.tick = () => {};
    scene.update(engine, engine.aimPosition());
    return { aim: input.snapshot(), target: engine.pitch.target, status: engine.pitch.status, swingTime: engine.lastSwingTime };
  });
  expect(automatic.aim.x).toBeCloseTo(automatic.target.x, 7);
  expect(automatic.aim.y).toBeCloseTo(automatic.target.y, 7);
  expect(automatic.status).toBe('PENDING');
  expect(automatic.swingTime).toBe(-Infinity);
  const bounds = await page.locator('#strike-zone').boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + bounds.height * 0.2);
  expect(await page.evaluate(() => window.__swingDev.input.snapshot())).toEqual(automatic.aim);
  await page.evaluate(() => { window.__swingDev.engine.tick = window.__originalGameTick; });
  await page.locator('#camera-larger').click();
  await page.keyboard.press('Escape'); // Works even when a camera button has focus.
  await expect(page.locator('#pause-overlay')).toBeVisible();
  const paused = await page.evaluate(() => window.__swingDev.engine.time);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__swingDev.engine.time)).toBe(paused);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-overlay')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__swingDev.engine.time)).toBeGreaterThan(paused);
  await page.screenshot({ path: 'test-results/the-swing-desktop.png' });
  expect(errors).toEqual([]);
});

test('model failure stays in loading and offers retry, never falls back to dev controls', async ({ page }) => {
  await page.route('**/models/manifest.json', route => route.fulfill({ status: 503, body: '{}' }));
  await page.addInitScript(() => {
    window.__settingsRequests = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      if (String(input).includes('config/game.json') || String(input).includes('models/manifest.json')) window.__settingsRequests.push({ path: String(input), cache: options?.cache });
      return originalFetch(input, options);
    };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { throw new DOMException('Denied for test', 'NotAllowedError'); } });
  });
  await page.goto('/');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#status-title')).toContainText('모델');
  await expect(page.locator('#dev-label')).toBeHidden();
  expect(await page.evaluate(() => window.__swingDev)).toBeUndefined();
  const requests = await page.evaluate(() => window.__settingsRequests);
  expect(requests.some(request => request.path.includes('config/game.json') && request.cache === 'no-store')).toBe(true);
  expect(requests.some(request => request.path.includes('models/manifest.json') && request.cache === 'no-store')).toBe(true);
  await page.keyboard.press('Space');
  await expect(page.locator('#status-overlay')).toBeVisible();
});

test('supplied V1.0 model actually loads and performs local PoseNet and class inference', async ({ page }) => {
  test.setTimeout(180000);
  const outgoing = [];
  page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:5173')) outgoing.push(request.url()); });
  await page.goto('/?dev=1');
  await expect(page.locator('#status-overlay')).toBeHidden();
  const result = await page.evaluate(async () => {
    const { PoseModel } = await import('/src/ai/model.js');
    const config = await (await fetch('/config/game.json')).json();
    const model = new PoseModel(config.ai);
    await model.load();
    const image = new Image();
    image.src = '/tests/fixtures/non-swing.jpg';
    await image.decode();
    const first = await model.predict(image);
    const baseline = model.tf.memory().numTensors;
    for (let i = 0; i < 3; i++) await model.predict(image);
    const after = model.tf.memory().numTensors;
    const output = { swing: first.swing, nonSwing: first.nonSwing, keypoints: first.pose?.keypoints?.length || 0, baseline, after, labels: model.manifest.labels };
    model.dispose();
    return output;
  });
  expect(result.labels).toEqual(['non_swing', 'swing']);
  expect(Number.isFinite(result.swing)).toBe(true);
  expect(Number.isFinite(result.nonSwing)).toBe(true);
  expect(result.swing + result.nonSwing).toBeCloseTo(1, 4);
  expect(result.keypoints).toBe(17);
  expect(result.after).toBeLessThanOrEqual(result.baseline);
  expect(outgoing).toEqual([]);
});
