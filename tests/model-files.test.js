import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { prepareModel } from '../scripts/prepare-model.mjs';
import { verifyModel } from '../scripts/verify-model.mjs';
import { sha256 } from '../scripts/model-files.mjs';
import { resolveSwingLabel, classifierProbabilities } from '../src/ai/model.js';

async function fixture(t) {
  const workspace = resolve('.');
  const root = resolve(workspace, '.model-test-' + randomUUID());
  await mkdir(root);
  t.after(async () => {
    assert.match(relative(workspace, root), /^\.model-test-/);
    await rm(root, { recursive: true });
  });
  const source = resolve(root, 'export');
  const output = resolve(root, 'public');
  await mkdir(source);
  await mkdir(output);
  await writeFile(resolve(source, 'metadata.json'), JSON.stringify({ packageName: '@teachablemachine/pose', labels: ['non_swing', 'swing'] }));
  await writeFile(resolve(source, 'model.json'), JSON.stringify({ weightsManifest: [{ paths: ['weights.bin'] }] }));
  await writeFile(resolve(source, 'weights.bin'), 'trained-fixture-bytes');
  return { source, output };
}

test('model replacement copies original bytes and refuses to overwrite an existing version', async t => {
  const { source, output } = await fixture(t);
  const manifest = await prepareModel(source, 'v1.1', output);
  const original = await readFile(resolve(output, 'models/v1.1/weights.bin'));
  assert.equal(manifest.hashes['weights.bin'], sha256(original));
  await writeFile(resolve(source, 'weights.bin'), 'replacement-bytes');
  await assert.rejects(prepareModel(source, 'v1.1', output), /already exists/);
  assert.deepEqual(await readFile(resolve(output, 'models/v1.1/weights.bin')), original);
});

test('replacement verifier follows the selected PoseNet path and rejects modified shards', async t => {
  const { source, output } = await fixture(t);
  const manifest = await prepareModel(source, 'v1.2', output);
  const poseRoot = resolve(output, 'models/custom-pose');
  await mkdir(poseRoot);
  const model = JSON.stringify({ weightsManifest: [{ paths: ['base.bin'] }] });
  const weight = Buffer.from('base-model-shard');
  await writeFile(resolve(poseRoot, 'model.json'), model);
  await writeFile(resolve(poseRoot, 'base.bin'), weight);
  await writeFile(resolve(poseRoot, 'SOURCE.json'), JSON.stringify({ hashes: { 'model.json': sha256(model), 'base.bin': sha256(weight) } }));
  manifest.poseNetModel = 'models/custom-pose/model.json';
  await writeFile(resolve(output, 'models/manifest.json'), JSON.stringify(manifest));
  assert.equal((await verifyModel(output)).version, '1.2');
  await writeFile(resolve(poseRoot, 'base.bin'), 'tampered-base-model');
  await assert.rejects(verifyModel(output), /PoseNet SHA256 mismatch/);
});

test('invalid export paths fail before publishing a model version', async t => {
  const { source, output } = await fixture(t);
  await writeFile(resolve(source, 'model.json'), JSON.stringify({ weightsManifest: [{ paths: ['../outside.bin'] }] }));
  await assert.rejects(prepareModel(source, 'v1.3', output), /Unsafe model path/);
});

test('replacement accepts Swing/Others and a legacy three-class export without rewriting any source bytes', async t => {
  for (const labels of [['Others', 'Swing'], ['Ready', 'Swing', 'Waiting']]) {
    const { source, output } = await fixture(t);
    const metadata = JSON.stringify({ packageName: '@teachablemachine/pose', labels });
    await writeFile(resolve(source, 'metadata.json'), metadata);
    const manifest = await prepareModel(source, 'v2.0', output);
    assert.deepEqual(manifest.labels, labels);
    assert.equal(await readFile(resolve(output, 'models/v2.0/metadata.json'), 'utf8'), metadata);
    assert.equal(await readFile(resolve(source, 'metadata.json'), 'utf8'), metadata);
  }
});

test('named Swing mapping handles metadata and probability arrays in different orders and case', () => {
  for (const labels of [['Others', 'Swing'], ['Ready', 'swing', 'Waiting'], ['Swing', 'Others']]) {
    const swingLabel = resolveSwingLabel(labels, 'swing');
    const nonSwingLabels = labels.filter(name => name.toLowerCase() !== 'swing');
    const predictions = [...labels].reverse().map(className => ({
      className, probability: className.toLowerCase() === 'swing' ? 0.8 : 0.2 / nonSwingLabels.length,
    }));
    const result = classifierProbabilities(predictions, labels, swingLabel);
    assert.equal(result.classifierValid, true);
    assert.equal(result.swing, 0.8);
    assert.equal(result.nonSwing, 0.2);
  }
});

test('missing Swing, duplicate labels and invalid classifier outputs fail explicitly', () => {
  assert.throws(() => resolveSwingLabel(['Ready', 'Others']), /Swing/);
  assert.throws(() => resolveSwingLabel(['Swing', 'swing']), /클래스 이름/);
  for (const predictions of [
    [{ className: 'Others', probability: 1 }],
    [{ className: 'Others', probability: 0 }, { className: 'Swing', probability: 0 }],
    [{ className: 'Others', probability: 0.2 }, { className: 'Swing', probability: NaN }],
  ]) assert.equal(classifierProbabilities(predictions, ['Swing', 'Others'], 'Swing').classifierValid, false);
});
