import { test, expect } from '@playwright/test';

test('production build loads actual model under a GitHub Pages style repository subpath', async ({ page }) => {
  test.setTimeout(180000);
  const errors = [];
  const failedResponses = [];
  const outsideRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) failedResponses.push(response.url()); });
  page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:4173/Ai-assignment/')) outsideRequests.push(request.url()); });
  await page.goto('http://127.0.0.1:4173/Ai-assignment/');
  await expect(page.locator('#status-overlay')).toBeHidden({ timeout: 120000 });
  await expect(page.locator('#stadium canvas')).toBeVisible();
  await expect(page.locator('#dev-label')).toBeHidden();
  await page.waitForTimeout(1500);
  await expect(page.locator('#status-overlay')).toBeHidden();
  const capture = await page.evaluate(() => {
    const video = document.getElementById('camera');
    return { active: video.srcObject?.active, width: video.videoWidth, height: video.videoHeight, debug: Boolean(window.__swingDev) };
  });
  expect(capture.active).toBe(true);
  expect(capture.width).toBeGreaterThan(0);
  expect(capture.height).toBeGreaterThan(0);
  expect(capture.debug).toBe(false);
  expect(errors).toEqual([]);
  expect(failedResponses).toEqual([]);
  expect(outsideRequests).toEqual([]);
});
