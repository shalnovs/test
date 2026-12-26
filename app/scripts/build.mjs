import { checkBundleResources } from './check-bundle-resources.mjs';
import './prepare-face-assets.mjs';
import './prepare-recognition-assets.mjs';
import { spawnSync } from 'node:child_process';
checkBundleResources();
await import('./build-reader.mjs');
for (const [script, args] of [
  ['node_modules/typescript/bin/tsc', ['-b']],
  ['node_modules/vite/bin/vite.js', ['build']],
]) {
  const result = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env: process.env });
  if (result.status !== 0) process.exit(result.status || 1);
}
