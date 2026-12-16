import { resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';

export function under(root, name) {
  const path = resolve(root, name);
  const subpath = relative(root, path);
  if (!subpath || subpath === '..' || subpath.startsWith('..' + sep) || isAbsolute(subpath)) throw new Error(`Unsafe model path: ${name}`);
  return path;
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
