// Non-visual tests of the actual HTML artifact, in isolation from the desktop API.
import { readFile } from 'node:fs/promises';
import { webcrypto, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';

const template = await readFile('target/reader/index.html', 'utf8');
const token = '__FAMILY_READER_PAYLOAD__';
const example = {
  title: 'Родъ Орловыхъ',
  current: 'p0',
  theme: 0,
  data: {
    people: [
      { id: 'p0', given_name: 'Ирина', surname: 'Орлова', autobiography: '<b>Книга</b>', birth_date: '1940' },
      { id: 'p1', given_name: 'Павел', surname: 'Орлов', birth_date: '1960' },
    ],
    relationships: [{ id: 'r0', kind: 'parent', from_id: 'p0', to_id: 'p1' }],
    events: [],
    tags: [],
    media: [],
    texts: [],
    text_links: [],
    facts: [],
    sources: [],
  },
};
function insert(value) {
  return template.replace(token, () =>
    JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026'),
  );
}
const plain = { format: 'letopis/1', encrypted: false, content: JSON.stringify(example) };
const html = insert(plain);
test('one offline page, embedded fonts and illustrations, no network or editor', () => {
  assert.equal(template.split(token).length, 2);
  assert.ok(!html.includes(token));
  const js = html.slice(html.indexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));
  assert.ok(html.includes("script-src 'sha256-" + createHash('sha256').update(js).digest('base64') + "'"));
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(html.includes('data:font/woff2;base64,'));
  assert.ok(html.includes('data:image/webp;base64,'));
  for (const name of [
    'site_start',
    'archive.invoke',
    '__TAURI_INTERNALS__',
    'family.sqlite',
    'switch_library',
    '/api',
    'add_video_url',
    'import_media_batch',
    'site_save',
    'save_site',
  ])
    assert.ok(!js.includes(name), name);
  assert.equal(html.match(/<script[^>]+src=/g), null);
  assert.ok(!js.includes('Соколовыхъ'));
});
function openPage(source, olderWebKit = false) {
  const errors = [];
  const console = new VirtualConsole();
  console.on('jsdomError', (e) => errors.push(e.message));
  const instance = new JSDOM(source.replace(/<style>[\s\S]*?<\/style>/, ''), {
    runScripts: 'dangerously',
    url: 'https://archive.example.invalid/book/index.html',
    virtualConsole: console,
    beforeParse(win) {
      if (olderWebKit) {
        delete win.Object.hasOwn;
        delete win.Array.prototype.findLast;
        delete win.Array.prototype.at;
        delete win.structuredClone;
      }
      win.TextEncoder = TextEncoder;
      win.TextDecoder = TextDecoder;
      Object.defineProperty(win, 'crypto', { value: webcrypto });
      win.fetch = () => {
        throw new Error('Unexpected request');
      };
    },
  });
  const { document } = instance.window;
  async function find(selector) {
    for (let i = 0; i < 140; i++) {
      if (errors.length) throw new Error(errors.join('\n'));
      const got = document.querySelector(selector);
      if (got) return got;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Missing ' + selector + ' ' + document.body.textContent.slice(0, 115));
  }
  return { document, find, errors, close: () => instance.window.close() };
}
test('compiled reader opens a profile via the tree with early Monterey APIs and no desktop service', async () => {
  const page = openPage(html, true);
  try {
    const button = await page.find('.cover button.primary');
    button.click();
    const card = await page.find('#family .medal');
    assert.equal(page.document.querySelectorAll('#family .medal').length, 2);
    card.click();
    const story = await page.find('#bio .story');
    assert.equal(story.textContent, '<b>Книга</b>');
    assert.equal(story.querySelector('b'), null);
    assert.equal(page.document.querySelector('.publish-button'), null);
    assert.equal(page.errors.length, 0);
  } finally {
    page.close();
  }
});
test('compiled reader can unlock a protected website using only its password', async () => {
  const pass = 'test edition only';
  const salt = webcrypto.getRandomValues(new Uint8Array(16)),
    iv = webcrypto.getRandomValues(new Uint8Array(12));
  const root = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const secret = await webcrypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const encrypted = await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    secret,
    new TextEncoder().encode(JSON.stringify(example)),
  );
  const text = insert({
    format: 'letopis/1',
    encrypted: true,
    content: Buffer.from(encrypted).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    salt: Buffer.from(salt).toString('base64'),
  });
  assert.ok(!text.includes(pass) && !text.includes('Ирина'));
  const page = openPage(text);
  try {
    const input = await page.find('#pass');
    const win = page.document.defaultView;
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, pass);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    (await page.find('form')).dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await page.find('.cover button.primary');
    assert.equal(page.errors.length, 0);
  } finally {
    page.close();
  }
});
