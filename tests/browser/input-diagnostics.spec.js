import { test, expect } from '@playwright/test';

function records(page) {
  const result = [];
  page.on('console', async message => {
    if (!message.text().includes('[THE SWING]')) return;
    const args = await Promise.all(message.args().map(arg => arg.jsonValue().catch(() => null)));
    if (args[1] && typeof args[1] === 'object') result.push({ tag: args[0], ...args[1] });
  });
  return result;
}

async function mockModel(page) {
  await page.route(/\/src\/ai\/model\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'text/javascript', body: `
    const control = window.__motionTest = { swing: .5, nonSwing: .5, wrist: 1 };
    export class PoseModel {
      constructor(config) { this.config=config; this.model=null; this.preprocessing=config.preprocessing; this.tf={getBackend:()=> 'test-backend'}; }
      async load() { this.model={}; this.metadata={labels:['non_swing','swing']}; this.manifest={version:'1.0',directory:'models/v1.0/'}; return this; }
      async predict(video) {
        const pose={keypoints:[['leftShoulder',.35,.3],['rightShoulder',.65,.3],['leftWrist',.4,.55],['rightWrist',.6,.55]].map(([part,x,y])=>({part,score:part.includes('Wrist')?control.wrist:1,position:{x,y}}))};
        return {pose,swing:control.swing,nonSwing:control.nonSwing,diagnostics:{inferenceMs:20,poseMs:18,classifierMs:2,sourceWidth:video.videoWidth,sourceHeight:video.videoHeight,preprocessing:this.preprocessing}};
      }
      dispose() { this.model=null; }
    }
  ` }));
  await page.route('**/config/game.json', async route => {
    const response = await route.fetch();
    const config = await response.json();
    config.ai.diagnostics.intervalMs = 0;
    await route.fulfill({ response, json: config });
  });
}

test('Space hits through the real game engine in explicit dev mode without an AI model', async ({ page }) => {
  const logs = records(page);
  await page.goto('/?dev=1');
  await expect(page.locator('#status-overlay')).toBeHidden();
  await page.evaluate(() => {
    const { engine, input } = window.__swingDev;
    while (!engine.pitch?.release) engine.tick(.1);
    if (engine.time > engine.pitch.arrivalTime) {
      while (engine.pitch) engine.tick(.1);
      while (!engine.pitch?.release) engine.tick(.1);
    }
    engine.tick(engine.pitch.arrivalTime - engine.time);
    input.aim = { ...engine.pitch.target, time: engine.time };
    engine.tick = () => {}; // Freeze only the test clock at exact contact.
  });
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__swingDev.engine.pitch.status)).toBe('HIT');
  await expect.poll(() => logs.some(row => row.source === 'space' && row.hitAccepted === true)).toBe(true);
});

test('normal AI reports probabilities, source dimensions and events even with a hidden current wrist', async ({ page }) => {
  const logs = records(page);
  await mockModel(page);
  await page.goto('/');
  await expect(page.locator('#status-overlay')).toBeHidden();
  await expect.poll(() => logs.some(row => row.aimUpdated === true && row.swing === .5 && row.nonSwing === .5)).toBe(true);
  await page.evaluate(() => Object.assign(window.__motionTest, { swing: .95, nonSwing: .05, wrist: .1 }));
  await expect.poll(() => logs.some(row => row.source === 'ai' && row.eventEmitted === true && row.upperBodyTracked === false)).toBe(true);
  expect(logs.some(row => row.sourceWidth > 0 && row.sourceHeight > 0 && row.inferenceMs === 20)).toBe(true);
  await expect(page.locator('#dev-label')).toBeHidden();
  await expect(page.locator('#status-overlay')).toBeHidden();
});

test('Space test input can bypass AI recognition in an explicitly opted-in camera game', async ({ page }) => {
  const logs = records(page);
  await mockModel(page);
  await page.goto('/?testInput=1');
  await expect(page.locator('#status-overlay')).toBeHidden();
  await page.keyboard.press('Space');
  await expect.poll(() => logs.some(row => row.source === 'test-space' && row.eventEmitted && row.syntheticAimTimestamp)).toBe(true);
  await expect(page.locator('#dev-label')).toBeHidden();
});
