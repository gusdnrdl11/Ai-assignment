import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { prepareModel } from '../scripts/prepare-model.mjs';
import { verifyModel } from '../scripts/verify-model.mjs';
import { sha256 } from '../scripts/model-files.mjs';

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
