import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicResources = {
  '../assets/places.sqlite': 'places.sqlite',
  '../assets/GeoNames-NOTICE.txt': 'GeoNames-NOTICE.txt',
  '../assets/places-manifest.json': 'places-manifest.json',
};

// Tauri uses JSON Merge Patch: null removes a key, objects merge recursively.
export function mergeConfig(base, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const result = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = mergeConfig(result[key], value);
  }
  return result;
}

export function assertPublicResources(config, label = 'bundle') {
  const resources = config.bundle?.resources;
  if (!resources || Array.isArray(resources) || typeof resources !== 'object') {
    throw new Error(`${label}: installer resources must use the explicit public allowlist`);
  }
  const entries = Object.entries(resources);
  if (entries.length !== Object.keys(publicResources).length || entries.some(
    ([source, target]) => publicResources[source] !== target,
  )) {
    throw new Error(`${label}: installer may contain only the public settlement catalog and its notices; family data and seed are forbidden`);
  }
  return entries;
}

export function checkBundleResources(root = appRoot, environment = process.env) {
  const directory = join(root, 'src-tauri');
  const read = name => JSON.parse(readFileSync(join(directory, name), 'utf8').replace(/^\uFEFF/, ''));
  const base = read('tauri.conf.json');
  assertPublicResources(base, 'tauri.conf.json');
  for (const name of readdirSync(directory).filter(name => /^tauri\..*\.json$/.test(name) && name !== 'tauri.conf.json')) {
    assertPublicResources(mergeConfig(base, read(name)), name);
  }
  if (environment.TAURI_CONFIG) {
    assertPublicResources(mergeConfig(base, JSON.parse(environment.TAURI_CONFIG)), 'TAURI_CONFIG');
  }
  console.log('Installer resources verified: public catalog only; no family archive, photographs or documents.');
  return { containsFamilyData: false, resources: Object.values(publicResources) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkBundleResources();
}
