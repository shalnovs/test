import type { Edition } from './model';
export type Envelope = {
  format: 'letopis/1';
  encrypted: boolean;
  content: string;
  iv?: string;
  salt?: string;
};
function encode(bytes: Uint8Array) {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x6000)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  return parts.join('');
}
function decode(value: string) {
  const raw = atob(value),
    bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle)
    throw new Error('Для ввода пароля откройте страницу по HTTPS или сохраните её как файл на компьютере.');
  const root = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function pack(book: Edition, password?: string): Promise<Envelope> {
  const json = JSON.stringify(book);
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > 64 * 1024 * 1024)
    throw new Error('Размер книги превысил 64 МБ. Выберите меньше снимков или одну ветвь.');
  if (!password) return { format: 'letopis/1', encrypted: false, content: json };
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt), bytes);
  return {
    format: 'letopis/1',
    encrypted: true,
    content: encode(new Uint8Array(encrypted)),
    salt: encode(salt),
    iv: encode(iv),
  };
}
export async function unpack(payload: Envelope, password = ''): Promise<Edition> {
  if (payload.format !== 'letopis/1') throw new Error('Неизвестный формат летописи.');
  if (!payload.encrypted) return JSON.parse(payload.content);
  const secret = await key(password, decode(payload.salt!));
  try {
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(payload.iv!) },
      secret,
      decode(payload.content),
    );
    return JSON.parse(new TextDecoder().decode(clear));
  } catch {
    throw new Error('Пароль не подошёл или файл повреждён.');
  }
}
