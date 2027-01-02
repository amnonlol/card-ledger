// Encryption for the web copy, with the Web Crypto API (in Node.js and in the browser alike).
// The password becomes an AES-256-GCM key through PBKDF2-SHA-256. Each encrypted file is the
// 12-byte IV followed by the ciphertext and its tag; a wrong key fails to decrypt.

export const PBKDF2_ITERATIONS = 600_000;

const subtle = () => globalThis.crypto.subtle;

/** The AES key for `password`. `extractable` only where the key must be saved (the publish script). */
export async function deriveKey(password, salt, iterations = PBKDF2_ITERATIONS, { extractable = false } = {}) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

export function importRawKey(bytes) {
  return subtle().importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function exportRawKey(key) {
  return new Uint8Array(await subtle().exportKey('raw', key));
}

export async function encrypt(key, bytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return out;
}

/** Throws (an OperationError) when the key is wrong or the data was changed. */
export async function decrypt(key, bytes) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
}

export async function sha256Hex(bytes) {
  const digest = new Uint8Array(await subtle().digest('SHA-256', bytes));
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function toBase64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromBase64(text) {
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
}
