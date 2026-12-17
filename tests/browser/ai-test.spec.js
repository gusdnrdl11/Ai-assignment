import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const imageFile = {
  name: 'local-pose.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9ZkAAAAASUVORK5CYII=', 'base64'),
};

async function mockModel(page) {
  await page.route(/\/src\/ai\/model\.js(?:\?.*)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const metrics = window.__aiTest = { loads: 0, predictions: 0, active: 0, maxActive: 0, disposed: 0, delay: 20, swing: .9, posePresent: true, preprocessing: null, sources: [] };
      const pose = { keypoints: ['leftShoulder', 'rightShoulder', 'leftWrist', 'rightWrist'].map(part => ({ part, score: .95, position: { x: .5, y: .5 } })) };
      export class PoseModel {
        constructor(config) {
          this.config = config;
          this.canvas = document.createElement('canvas');
          this.canvas.width = this.canvas.height = config.inputSize;
          this.preprocessing = { fit: 'contain', mirror: false, background: '#000000', ...config.preprocessing };
          this.tf = { getBackend: () => 'mock-webgl' };
        }
        async load() {
          metrics.loads++;
          this.manifest = { name: 'Diagnostic fixture', version: 'test-1.0', directory: 'models/v1.0/', poseNetModel: 'models/posenet/model.json' };
          this.metadata = { labels: ['non_swing', 'swing'] };
          return this;
        }
        setPreprocessing(partial) { Object.assign(this.preprocessing, partial); metrics.preprocessing = { ...this.preprocessing }; }
        async predict(source) {
          metrics.predictions++;
          metrics.active++;
          metrics.maxActive = Math.max(metrics.maxActive, metrics.active);
          const swing = metrics.swing;
          const preprocessing = { ...this.preprocessing };
          const sourceWidth = source.videoWidth || source.naturalWidth;
          const sourceHeight = source.videoHeight || source.naturalHeight;
          metrics.sources.push(source.tagName);
          const ctx = this.canvas.getContext('2d');
          ctx.fillStyle = preprocessing.mirror ? '#aa5522' : '#2255aa';
          ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
          await new Promise(resolve => setTimeout(resolve, metrics.delay));
          metrics.active--;
          return { pose: metrics.posePresent ? pose : null, swing, nonSwing: 1 - swing, diagnostics: { inferenceMs: metrics.delay, poseMs: metrics.delay - 2, classifierMs: 2, sourceWidth, sourceHeight, inputWidth: this.canvas.width, inputHeight: this.canvas.height, preprocessing, backend: 'mock-webgl' } };
        }
        dispose() { metrics.disposed++; this.canvas.width = this.canvas.height = 0; }
      }
    `,
  }));
}

async function openTestPage(page) {
  await mockModel(page);
  await page.goto('/ai-test.html');
  await expect(page.locator('#load-model')).toBeEnabled();
}

async function loadModel(page) {
  await page.locator('#load-model').click();
  await expect(page.locator('#model-version')).toContainText('test-1.0');
}

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['camera']);
});

test('model loading is explicit and independent of camera permission and shows actual metadata', async ({ page }) => {
  let cameraRequests = 0;
  await page.exposeFunction('recordCameraRequest', () => { cameraRequests++; });
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (...args) => { window.recordCameraRequest(); return original(...args); };
  });
  await openTestPage(page);
  expect(await page.evaluate(() => window.__aiTest.loads)).toBe(0);
  expect(cameraRequests).toBe(0);
  await loadModel(page);
  await expect(page.locator('#model-labels')).toHaveText('non_swing → swing');
  await expect(page.locator('#model-path')).toHaveText('/models/v1.0/model.json');
  await expect(page.locator('#backend')).toHaveText('mock-webgl');
  await expect(page.locator('#fit')).toHaveValue('contain');
  await expect(page.locator('#mirror')).not.toBeChecked();
  expect(cameraRequests).toBe(0);
  expect(await page.evaluate(() => window.__aiTest.predictions)).toBe(0);
});

test('a local image works without a camera and preprocessing changes reanalyze the same image', async ({ page }) => {
  await openTestPage(page);
  await page.locator('#image-file').setInputFiles(imageFile);
  await expect(page.locator('#raw-image')).toBeVisible();
  await expect(page.locator('#analyze-image')).toBeDisabled();
  await loadModel(page);
  await page.locator('#analyze-image').click();
  await expect(page.locator('#swing-value')).toHaveText('90.00%');
  await expect(page.locator('#non-swing-value')).toHaveText('10.00%');
  await expect(page.locator('#frame-interval')).toHaveText('정지 이미지');
  await expect(page.locator('#model-input')).toBeVisible();
  await expect(page.locator('#joint-leftWrist')).toHaveText('95.0%');
  const before = await page.locator('#model-input').evaluate(canvas => Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data));
  await page.locator('#fit').selectOption('cover');
  await page.locator('#mirror').check();
  await expect.poll(() => page.evaluate(() => window.__aiTest.preprocessing)).toMatchObject({ fit: 'cover', mirror: true });
  await expect(page.locator('#preprocessing-state')).toContainText('cover · 좌우 반전 켜짐');
  const after = await page.locator('#model-input').evaluate(canvas => Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data));
  expect(after).not.toEqual(before);
  expect(await page.evaluate(() => document.getElementById('raw-video').srcObject)).toBeNull();
  expect(await page.evaluate(() => window.__aiTest.sources.every(source => source === 'IMG'))).toBe(true);
  expect(await page.evaluate(() => window.__aiTest.maxActive)).toBe(1);
});

test('raw probabilities are independent of event threshold and sustained swings create one event', async ({ page }) => {
  await openTestPage(page);
  await loadModel(page);
  await page.locator('#connect-camera').click();
  await expect(page.locator('#event-count')).toHaveText('1');
  await expect.poll(() => page.evaluate(() => window.__aiTest.predictions)).toBeGreaterThan(4);
  await expect(page.locator('#event-count')).toHaveText('1');
  await page.locator('#swing-threshold').fill('0.95');
  await page.locator('#swing-threshold').dispatchEvent('change');
  await expect(page.locator('#event-count')).toHaveText('0');
  await expect(page.locator('#swing-value')).toHaveText('90.00%');
  await page.evaluate(() => { window.__aiTest.swing = .99; });
  await expect(page.locator('#event-count')).toHaveText('1');
  await page.locator('#release-threshold').fill('0.35');
  await page.locator('#release-threshold').dispatchEvent('change');
  await page.locator('#cooldown').fill('500');
  await page.locator('#cooldown').dispatchEvent('change');
  await expect(page.locator('#settings-state')).toContainText('테스트 설정 적용됨');
  await page.locator('#reset-settings').click();
  const currentConfig = await (await page.request.get('/config/game.json')).json();
  await expect(page.locator('#swing-threshold')).toHaveValue(String(currentConfig.ai.swingThreshold));
  await expect(page.locator('#release-threshold')).toHaveValue(String(currentConfig.ai.releaseThreshold));
  await expect(page.locator('#release-duration')).toHaveValue(String(currentConfig.ai.releaseDuration * 1000));
  await expect(page.locator('#cooldown')).toHaveValue(String(currentConfig.ai.cooldown * 1000));
});

test('stop drops an outstanding result, releases camera, and restarting never overlaps predictions', async ({ page }) => {
  await openTestPage(page);
  await loadModel(page);
  await page.evaluate(() => { window.__aiTest.delay = 600; });
  await page.locator('#connect-camera').click();
  await expect.poll(() => page.evaluate(() => window.__aiTest.active)).toBe(1);
  await page.locator('#stop').click();
  expect(await page.evaluate(() => document.getElementById('raw-video').srcObject)).toBeNull();
  await expect.poll(() => page.evaluate(() => window.__aiTest.active)).toBe(0);
  await expect(page.locator('#sample-count')).toHaveText('0');
  await expect(page.locator('#event-count')).toHaveText('0');
  const stoppedCount = await page.evaluate(() => window.__aiTest.predictions);
  await page.evaluate(() => { window.__aiTest.delay = 20; });
  await page.locator('#connect-camera').click();
  await expect.poll(() => page.evaluate(() => window.__aiTest.predictions)).toBeGreaterThan(stoppedCount + 2);
  expect(await page.evaluate(() => window.__aiTest.maxActive)).toBe(1);
  await page.locator('#stop').click();
});

test('a valid high classifier score creates an event even when aim joints are unavailable', async ({ page }) => {
  await openTestPage(page);
  await loadModel(page);
  await page.evaluate(() => { window.__aiTest.posePresent = false; });
  await page.locator('#connect-camera').click();
  await expect(page.locator('#event-count')).toHaveText('1');
  await expect(page.locator('#joint-leftWrist')).toHaveText('미검출');
  await expect(page.locator('#swing-value')).toHaveText('90.00%');
  await page.locator('#stop').click();
});

test('pagehide removes listeners, revokes local image URLs, and disposes model', async ({ page }) => {
  await page.addInitScript(() => {
    window.__revokedUrls = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = value => { window.__revokedUrls.push(value); revoke(value); };
  });
  await openTestPage(page);
  await loadModel(page);
  await page.locator('#image-file').setInputFiles(imageFile);
  await expect(page.locator('#analyze-image')).toBeEnabled();
  await page.locator('#analyze-image').click();
  await expect(page.locator('#sample-count')).toHaveText('1');
  const blobUrl = await page.locator('#raw-image').getAttribute('src');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => page.evaluate(() => window.__aiTest.disposed)).toBe(1);
  expect(await page.evaluate(() => window.__revokedUrls)).toContain(blobUrl);
  expect(await page.locator('#model-input').evaluate(canvas => canvas.width)).toBe(0);
  await expect(page.locator('#load-model')).toBeDisabled();
  await expect(page.locator('#connect-camera')).toBeDisabled();
});

test('diagnostic entry and config resolve under the production repository subpath', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:4173/Ai-assignment/ai-test.html');
  await expect(page.getByRole('heading', { name: 'AI 인식 테스트', exact: true })).toBeVisible();
  await expect(page.locator('#load-model')).toBeEnabled();
  await expect(page.locator('.game-link')).toHaveAttribute('href', './');
  expect(errors).toEqual([]);
});

test('diagnostic page loads actual V1.0 weights and reanalyzes a local image with mirrored input', async ({ page }) => {
  test.setTimeout(180000);
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  await page.addInitScript(() => {
    window.__actualDiagnosticCameraRequests = 0;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (...args) => {
      window.__actualDiagnosticCameraRequests++;
      return original(...args);
    };
  });
  await page.goto('/ai-test.html');
  await expect(page.locator('#load-model')).toBeEnabled();
  await page.locator('#load-model').click();
  await expect(page.locator('#model-version')).toHaveText('THE SWING Pose / 1.0.0', { timeout: 120000 });
  await expect(page.locator('#model-labels')).toHaveText('non_swing → swing');
  await expect(page.locator('#model-path')).toHaveText('/models/v1.0/model.json');
  await expect(page.locator('#pose-path')).toHaveText('/models/posenet/mobilenet-075-stride16/model.json');
  expect(requests.some(url => url.includes('/models/v1.0/weights.bin'))).toBe(true);
  const localImage = fileURLToPath(new URL('../fixtures/non-swing.jpg', import.meta.url));
  await page.locator('#image-file').setInputFiles(localImage);
  await expect(page.locator('#analyze-image')).toBeEnabled();
  await page.locator('#analyze-image').click();
  await expect(page.locator('#sample-count')).toHaveText('1', { timeout: 45000 });
  await expect(page.locator('#model-input')).toBeVisible();
  await expect(page.locator('#model-input-size')).toHaveText('400 × 400');
  await expect(page.locator('#inference-time')).toHaveText(/^\d+(?:\.\d+)? ms$/);

  const readResult = () => page.evaluate(() => ({
    probabilities: ['swing-value', 'non-swing-value'].map(id => Number.parseFloat(document.getElementById(id).textContent)),
    rawProbabilities: ['swing-bar', 'non-swing-bar'].map(id => document.getElementById(id).value),
    pixels: document.getElementById('model-input').toDataURL(),
    width: document.getElementById('model-input').width,
    height: document.getElementById('model-input').height,
  }));
  const first = await readResult();
  for (const probability of first.probabilities) {
    expect(Number.isFinite(probability)).toBe(true);
    expect(probability).toBeGreaterThanOrEqual(0);
    expect(probability).toBeLessThanOrEqual(100);
  }
  expect(first.probabilities[0] + first.probabilities[1]).toBeCloseTo(100, 1);
  expect([first.width, first.height]).toEqual([400, 400]);
  await page.locator('#mirror').check();
  await expect(page.locator('#preprocessing-state')).toContainText('좌우 반전 켜짐');
  await expect(page.locator('#status')).toContainText('이미지 분석 완료', { timeout: 45000 });
  await expect(page.locator('#sample-count')).toHaveText('1');
  const mirrored = await readResult();
  expect(mirrored.pixels).not.toBe(first.pixels);
  // A model may be mirror invariant or output saturated values. What matters
  // is that actual pixels change and both results remain valid probabilities.
  for (const probability of mirrored.probabilities) {
    expect(Number.isFinite(probability)).toBe(true);
    expect(probability).toBeGreaterThanOrEqual(0);
    expect(probability).toBeLessThanOrEqual(100);
  }
  expect(mirrored.probabilities[0] + mirrored.probabilities[1]).toBeCloseTo(100, 1);
  expect(await page.evaluate(() => window.__actualDiagnosticCameraRequests)).toBe(0);
  expect(await page.evaluate(() => document.getElementById('raw-video').srcObject)).toBeNull();
  expect(errors).toEqual([]);
});
