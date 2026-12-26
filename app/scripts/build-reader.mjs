import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const [{ output }] = await build({
  configFile: false,
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  logLevel: 'error',
  build: {
    lib: {
      entry: 'src/letopis/reader-main.tsx',
      name: 'FamilyReader',
      formats: ['iife'],
      fileName: 'reader',
      cssFileName: 'reader',
    },
    target: ['es2022', 'safari15'],
    write: false,
    cssCodeSplit: false,
    minify: 'esbuild',
    assetsInlineLimit: () => true,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const js = output
  .find((a) => a.type === 'chunk')
  .code.trim()
  .replace(/<\/script/gi, '<\\/script');
const css = output.find((a) => a.fileName.endsWith('.css')).source;
if (output.length !== 2 || !js || !css || /\.woff2["')]|\.webp["')]/.test(css))
  throw new Error('Reader must be self-contained.');
for (const marker of [
  'site_start',
  'switch_library',
  'save_site',
  'import_media_batch',
  '__TAURI_INTERNALS__',
  'family.sqlite',
  '/api',
  'ipc://',
]) {
  if (js.includes(marker)) throw new Error('Unexpected desktop code in the reader: ' + marker);
}
const hash = createHash('sha256').update(js).digest('base64');
const html =
  '<!doctype html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow,noarchive"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'sha256-' +
  hash +
  "'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'\"><title>Родословная · Светлая летопись</title><style>" +
  css +
  '</style></head><body><div id="root"></div><noscript>Для просмотра книги включите JavaScript.</noscript><script type="application/json" id="data">__FAMILY_READER_PAYLOAD__</script><script>' +
  js +
  '</script></body></html>';
await mkdir('target/reader', { recursive: true });
await writeFile('target/reader/index.html', html);
console.log('Read-only website template ready (' + Buffer.byteLength(html) + ' bytes).');
