import { readFile } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { under, sha256 } from './model-files.mjs';

export async function verifyModel(root = resolve('public')) {
  root = resolve(root);
  const manifest = JSON.parse(await readFile(under(root, 'models/manifest.json'), 'utf8'));
  const modelRoot = under(root, manifest.directory);
  const topology = JSON.parse(await readFile(under(modelRoot, 'model.json'), 'utf8'));
  const files = ['model.json', 'metadata.json', ...topology.weightsManifest.flatMap(group => group.paths)];
  for (const file of files) {
    const actual = sha256(await readFile(under(modelRoot, file)));
    if (actual !== manifest.hashes[file]) throw new Error(`Model SHA256 mismatch: ${file}`);
  }
  const posePath = under(root, manifest.poseNetModel);
  const poseRoot = dirname(posePath);
  const source = JSON.parse(await readFile(under(poseRoot, 'SOURCE.json'), 'utf8'));
  const poseTopology = JSON.parse(await readFile(posePath, 'utf8'));
  const poseFiles = [basename(posePath), ...poseTopology.weightsManifest.flatMap(group => group.paths)];
  for (const file of poseFiles) {
    const actual = sha256(await readFile(under(poseRoot, file)));
    if (actual !== source.hashes[file]) throw new Error(`PoseNet SHA256 mismatch: ${file}`);
  }
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const manifest = await verifyModel();
  console.log(`Model V${manifest.version} and active local PoseNet: SHA256 verified`);
}
