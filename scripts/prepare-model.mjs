import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { under, sha256 } from './model-files.mjs';

// Copy an existing trained export unchanged. Existing versions are immutable.
export async function prepareModel(source, version, publicRoot = resolve('public'), swingClass = 'Swing') {
  source = resolve(source);
  publicRoot = resolve(publicRoot);
  if (!/^v\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error('Version must look like v1.1');
  const modelRoot = under(publicRoot, 'models');
  const target = under(modelRoot, version);
  const metadata = JSON.parse(await readFile(under(source, 'metadata.json'), 'utf8'));
  const topology = JSON.parse(await readFile(under(source, 'model.json'), 'utf8'));
  const normalizedLabels = metadata.labels?.map(name => typeof name === 'string' ? name.trim().toLowerCase() : '');
  if (metadata.packageName !== '@teachablemachine/pose' || !(normalizedLabels?.length >= 2)
    || normalizedLabels.some(name => !name) || new Set(normalizedLabels).size !== normalizedLabels.length
    || !normalizedLabels.includes(swingClass.trim().toLowerCase())) {
    throw new Error('A Teachable Machine Pose export with unique class names including Swing is required.');
  }
  const files = ['model.json', 'metadata.json', ...topology.weightsManifest.flatMap(group => group.paths)];
  const buffers = new Map();
  for (const name of files) {
    under(target, name);
    buffers.set(name, await readFile(under(source, name)));
  }
  await mkdir(modelRoot, { recursive: true });
  try { await mkdir(target); } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Model version ${version} already exists; choose a new version to preserve the original.`);
    throw error;
  }
  const hashes = {};
  for (const [name, bytes] of buffers) {
    const destination = under(target, name);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: 'wx' });
    hashes[name] = sha256(bytes);
  }
  const manifest = {
    version: version.slice(1), name: 'THE SWING Pose', runtime: 'teachable-machine-pose',
    directory: `models/${version}/`,
    poseNetModel: 'models/posenet/mobilenet-075-stride16/model.json',
    preprocessing: { mirror: false, preserveAspect: true, padding: '#000000' },
    labels: metadata.labels, source: basename(source), exportedAt: metadata.timeStamp, hashes,
  };
  await writeFile(under(modelRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const manifest = await prepareModel(process.argv[2] || 'my-pose-model', process.argv[3] || 'v1.0', undefined, process.argv[4] || 'Swing');
  console.log(JSON.stringify({ version: manifest.version, labels: manifest.labels, files: Object.keys(manifest.hashes) }, null, 2));
}
