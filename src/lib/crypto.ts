/*
 * Encryption primitives: AES-GCM with a key derived from a passphrase by PBKDF2 (SHA-256,
 * 310,000 iterations, random salt). Used for passphrase-protected backups, and the slow hash
 * for the app lock. Everything here is Web Crypto.
 */

export const PBKDF2_ITERATIONS = 310_000;
const PREFIX = "enc:v1:";

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomSalt(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(16));
}

async function baseKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret.normalize("NFKC")), "PBKDF2", false, ["deriveKey", "deriveBits"]);
}

/** The key never leaves the browser and cannot be read back out of it. */
export async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    await baseKey(passphrase),
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** A slow hash of a PIN or passphrase, for the app lock. */
export async function hashSecret(secret: string, salt: Uint8Array<ArrayBuffer>, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, await baseKey(secret), 256);
  return toBase64(new Uint8Array(bits));
}

/** Output: 12 random bytes (the nonce) followed by the ciphertext. */
export async function encryptBytes(
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer> | ArrayBuffer,
  additionalData?: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, ...(additionalData ? { additionalData } : {}) }, key, data),
  );
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv, 0);
  out.set(cipher, iv.length);
  return out;
}

export async function decryptBytes(
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer>,
  additionalData?: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: data.subarray(0, 12), ...(additionalData ? { additionalData } : {}) },
      key,
      data.subarray(12),
    ),
  );
}

export function isEncrypted(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export async function encryptText(key: CryptoKey, text: string): Promise<string> {
  return PREFIX + toBase64(await encryptBytes(key, new TextEncoder().encode(text)));
}

export async function decryptText(key: CryptoKey, value: string): Promise<string> {
  return new TextDecoder().decode(await decryptBytes(key, fromBase64(value.slice(PREFIX.length))));
}
