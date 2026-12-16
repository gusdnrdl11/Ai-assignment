import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const remote = 'https://storage.googleapis.com/tfjs-models/savedmodel/posenet/mobilenet/float/075/model-stride16.json';
const folder = resolve('public/models/posenet/mobilenet-075-stride16');
await mkdir(folder, { recursive: true });
async function download(url, name) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`PoseNet download failed: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  await writeFile(resolve(folder, name), data);
  return createHash('sha256').update(data).digest('hex');
}
const hashes = { 'model.json': await download(remote, 'model.json') };
const model = JSON.parse(await readFile(resolve(folder, 'model.json'), 'utf8'));
for (const name of model.weightsManifest.flatMap(group => group.paths)) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error('Unsafe PoseNet shard name');
  hashes[name] = await download(new URL(name, remote), name);
}
await writeFile(resolve(folder, 'SOURCE.json'), JSON.stringify({ url: remote, license: 'Apache-2.0', source: 'https://github.com/tensorflow/tfjs-models/tree/master/posenet', hashes }, null, 2) + '\n');
console.log(JSON.stringify({ poseNetFiles: Object.keys(hashes), local: folder }, null, 2));
