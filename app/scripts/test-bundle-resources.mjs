import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { assertPublicResources, checkBundleResources, mergeConfig } from './check-bundle-resources.mjs';

const clean = { bundle: { resources: {
  '../assets/places.sqlite': 'places.sqlite',
  '../assets/GeoNames-NOTICE.txt': 'GeoNames-NOTICE.txt',
  '../assets/places-manifest.json': 'places-manifest.json',
} } };

test('release configuration and all checked-in overrides exclude private archives', () => {
  assert.equal(checkBundleResources(undefined, {}).containsFamilyData, false);
});

test('rejects seed, renamed private databases, broad globs and array resources', () => {
  for (const resources of [
    { '../../archive/': 'seed/' },
    { '../../archive/family.sqlite': 'places.sqlite' },
    { '../assets/*': '' },
    ['../../archive'],
  ]) {
    assert.throws(() => assertPublicResources(mergeConfig(clean, { bundle: { resources } })));
  }
});

test('Tauri environment and local overrides cannot reintroduce seed data', () => {
  const root = mkdtempSync(join(tmpdir(), 'family-public-bundle-'));
  try {
    mkdirSync(join(root, 'src-tauri'));
    writeFileSync(join(root, 'src-tauri/tauri.conf.json'), JSON.stringify(clean));
    const privateOverride = { bundle: { resources: { '../../private/': 'seed/' } } };
    assert.throws(() => checkBundleResources(root, { TAURI_CONFIG: JSON.stringify(privateOverride) }));
    writeFileSync(join(root, 'src-tauri/tauri.installer.local.json'), JSON.stringify(privateOverride));
    assert.throws(() => checkBundleResources(root, {}));
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(root.includes('family-public-bundle-'));
    rmSync(root, { recursive: true });
  }
});
