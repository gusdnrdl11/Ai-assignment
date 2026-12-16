import { test, expect } from '@playwright/test';

/** Real Chromium camera plumbing with synthetic video; pose outputs isolate lifecycle. */
async function mockPose(page, { loadDelay = 0, hangFirstPrediction = false } = {}) {
  await page.route(/\/src\/ai\/model\.js(?:\?.*)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const metrics = window.__poseLifecycle = { loads: 0, predictions: 0, disposed: 0, allowNonSwing: true };
      const pose = { keypoints: [
        { part: 'leftShoulder', score: 1, position: { x: .35, y: .3 } },
        { part: 'rightShoulder', score: 1, position: { x: .65, y: .3 } },
        { part: 'leftWrist', score: 1, position: { x: .4, y: .55 } },
        { part: 'rightWrist', score: 1, position: { x: .6, y: .55 } }
      ] };
      export class PoseModel {
        constructor(config) { this.config = config; this.model = null; metrics.inputSize = config.inputSize; }
        async load() {
          metrics.loads++;
          await new Promise(resolve => setTimeout(resolve, ${loadDelay}));
          this.model = {};
          return this;
        }
        async predict(source) {
          metrics.predictions++;
          metrics.videoWidth = source.videoWidth;
          metrics.videoHeight = source.videoHeight;
          if (${hangFirstPrediction} && !sessionStorage.getItem('lifecycle-hang-observed')) {
            sessionStorage.setItem('lifecycle-hang-observed', '1');
            return new Promise(() => {});
          }
          return { pose, nonSwing: metrics.allowNonSwing ? 1 : 0, swing: metrics.allowNonSwing ? 0 : 1 };
        }
        dispose() { this.model = null; metrics.disposed++; }
      }
    `,
  }));
}

async function ready(page) {
  await expect(page.locator('#status-overlay')).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const video = document.getElementById('camera');
    return Boolean(video.srcObject?.active && video.videoWidth > 0);
  })).toBe(true);
}

async function endCurrentCamera(page) {
  await page.evaluate(() => {
    const track = document.getElementById('camera').srcObject.getVideoTracks()[0];
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
}

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['camera']);
});

test('normal mode connects virtual camera without dev fallback; display zoom preserves AI input and capture', async ({ page }) => {
  await mockPose(page);
  await page.goto('/');
  await ready(page);
  await expect(page.locator('#dev-label')).toBeHidden();
  expect(await page.evaluate(() => window.__swingDev)).toBeUndefined();
  await expect.poll(() => page.evaluate(() => window.__poseLifecycle.predictions)).toBeGreaterThan(1);
  const before = await page.evaluate(() => {
    const video = document.getElementById('camera');
    return { width: video.videoWidth, height: video.videoHeight, inputSize: window.__poseLifecycle.inputSize,
      displayWidth: document.querySelector('.camera-frame').getBoundingClientRect().width,
      settings: video.srcObject.getVideoTracks()[0].getSettings() };
  });
  await page.locator('#camera-larger').click();
  const after = await page.evaluate(() => {
    const video = document.getElementById('camera');
    return { width: video.videoWidth, height: video.videoHeight, inputSize: window.__poseLifecycle.inputSize,
      displayWidth: document.querySelector('.camera-frame').getBoundingClientRect().width,
      settings: video.srcObject.getVideoTracks()[0].getSettings() };
  });
  expect(after.displayWidth).toBeGreaterThan(before.displayWidth);
  expect(after.width).toBe(before.width);
  expect(after.height).toBe(before.height);
  expect(after.inputSize).toBe(before.inputSize);
  expect(after.settings).toEqual(before.settings);
});

test('ended camera pauses with retry and reconnect waits for valid non-swing before resuming', async ({ page }) => {
  await mockPose(page);
  await page.goto('/');
  await ready(page);
  await endCurrentCamera(page);
  await expect(page.locator('#status-title')).toContainText('카메라');
  await expect(page.locator('#retry')).toBeVisible();
  await page.evaluate(() => { window.__poseLifecycle.allowNonSwing = false; });
  await page.locator('#retry').click();
  await expect(page.locator('#status-title')).toContainText('다시 맞추');
  const count = await page.evaluate(() => window.__poseLifecycle.predictions);
  await expect.poll(() => page.evaluate(() => window.__poseLifecycle.predictions)).toBeGreaterThan(count + 1);
  await expect(page.locator('#status-overlay')).toBeVisible();
  await page.evaluate(() => { window.__poseLifecycle.allowNonSwing = true; });
  await ready(page);
  await expect(page.locator('#pause-overlay')).toBeHidden();
});

test('reconnecting a manually paused game preserves its pause until Escape', async ({ page }) => {
  await mockPose(page);
  await page.goto('/');
  await ready(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-overlay')).toBeVisible();
  await endCurrentCamera(page);
  await expect(page.locator('#retry')).toBeVisible();
  await page.locator('#retry').click();
  await ready(page);
  await expect(page.locator('#pause-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-overlay')).toBeHidden();
});

test('devicechange releases a still-live missing device and retry acquires a new stream', async ({ page }) => {
  await mockPose(page);
  await page.goto('/');
  await ready(page);
  const originalId = await page.evaluate(() => {
    window.__oldCameraTrack = document.getElementById('camera').srcObject.getVideoTracks()[0];
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
      configurable: true, value: async () => [{ kind: 'videoinput', deviceId: 'a-different-device' }],
    });
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    return window.__oldCameraTrack.id;
  });
  await expect(page.locator('#retry')).toBeVisible();
  expect(await page.evaluate(() => window.__oldCameraTrack.readyState)).toBe('ended');
  await page.locator('#retry').click();
  await ready(page);
  expect(await page.evaluate(() => document.getElementById('camera').srcObject.getVideoTracks()[0].id)).not.toBe(originalId);
});

test('pagehide releases virtual camera tracks, model and WebGL canvas', async ({ page }) => {
  await mockPose(page);
  await page.goto('/');
  await ready(page);
  await page.evaluate(() => {
    window.__lifecycleTracks = document.getElementById('camera').srcObject.getTracks();
    window.dispatchEvent(new Event('pagehide'));
  });
  await expect(page.locator('#stadium canvas')).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('camera').srcObject)).toBeNull();
  expect(await page.evaluate(() => window.__lifecycleTracks.every(track => track.readyState === 'ended'))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__poseLifecycle.disposed)).toBe(1);
});

test('hidden before model readiness starts paused and becoming visible still requires Escape', async ({ page }) => {
  await page.addInitScript(() => {
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
    window.__setVisibilityForTest = value => {
      hidden = value;
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  await mockPose(page, { loadDelay: 300 });
  await page.goto('/');
  await ready(page);
  await expect(page.locator('#pause-overlay')).toBeVisible();
  expect(await page.evaluate(() => window.__poseLifecycle.predictions)).toBe(0);
  await page.evaluate(() => window.__setVisibilityForTest(false));
  await expect(page.locator('#pause-overlay')).toBeVisible();
  expect(await page.evaluate(() => window.__poseLifecycle.predictions)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-overlay')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__poseLifecycle.predictions)).toBeGreaterThan(0);
});

test('camera ending during initial model load remains an error instead of starting with a dead stream', async ({ page }) => {
  await mockPose(page, { loadDelay: 900 });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => Boolean(document.getElementById('camera').srcObject?.active))).toBe(true);
  await endCurrentCamera(page);
  await expect(page.locator('#retry')).toBeEnabled();
  await expect(page.locator('#status-overlay')).toBeVisible();
  await expect(page.locator('#status-title')).toContainText('카메라');
  expect(await page.evaluate(() => window.__poseLifecycle.predictions)).toBe(0);
});

test('an unresolved inference timeout provides a working reload retry without overlapping predictions', async ({ page }) => {
  await page.route('**/config/game.json', async route => {
    const response = await route.fetch();
    const config = await response.json();
    config.ai.inferenceTimeout = 0.2;
    await route.fulfill({ response, json: config });
  });
  await mockPose(page, { hangFirstPrediction: true });
  await page.goto('/');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#status-title')).toContainText('지연');
  expect(await page.evaluate(() => window.__poseLifecycle.predictions)).toBe(1);
  await Promise.all([page.waitForEvent('domcontentloaded'), page.locator('#retry').click()]);
  await ready(page);
  await expect.poll(() => page.evaluate(() => window.__poseLifecycle.predictions)).toBeGreaterThan(1);
});
