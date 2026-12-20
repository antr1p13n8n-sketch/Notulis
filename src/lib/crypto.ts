// Client-Side End-to-End Encryption (Web Crypto API: PBKDF2 + AES-256-GCM)

const PBKDF2_ITERATIONS = 250_000;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateSaltBase64(): string {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return toBase64(salt);
}

export function generateStrongPassphrase(): string {
  const words = [
    "meranti", "cakrawala", "pelita", "sentosa", "samudra", "gemilang",
    "aksara", "kencana", "harmoni", "nusa", "lintang", "embun",
    "lestari", "cahaya", "swara", "prana",
  ];
  const randomBytes = crypto.getRandomValues(new Uint8Array(6));
  const picked = [
    words[randomBytes[0] % words.length],
    words[randomBytes[1] % words.length],
    words[randomBytes[2] % words.length],
    String(100 + (randomBytes[3] % 900)),
  ];
  return picked.join("-");
}

export async function deriveAesKey(passphrase: string, saltBase64: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const saltBytes = fromBase64(saltBase64);
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

export async function createVerifierHash(key: CryptoKey): Promise<string> {
  const jwk = await crypto.subtle.exportKey("jwk", key);
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`notula-verify:${jwk.k ?? ""}`));
  return toBase64(new Uint8Array(digest));
}

export async function getKeyFingerprint(key: CryptoKey): Promise<string> {
  const jwk = await crypto.subtle.exportKey("jwk", key);
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`fp:${jwk.k ?? ""}`));
  const hex = Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join(":");
  return hex;
}

export async function verifyPassphraseWithHash(
  passphrase: string,
  saltBase64: string,
  expectedHash: string
): Promise<CryptoKey | null> {
  const candidate = await deriveAesKey(passphrase, saltBase64);
  const candidateHash = await createVerifierHash(candidate);
  if (candidateHash !== expectedHash) {
    return null;
  }
  return candidate;
}

export async function encryptJsonPayload<T>(
  key: CryptoKey,
  data: T
): Promise<{ encryptedPayload: string; encryptionIv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    encoded
  );
  return {
    encryptedPayload: toBase64(new Uint8Array(cipherBuffer)),
    encryptionIv: toBase64(iv),
  };
}

export async function decryptJsonPayload<T>(
  key: CryptoKey,
  encryptedPayload: string,
  encryptionIv: string
): Promise<T> {
  const iv = fromBase64(encryptionIv);
  const ciphertext = fromBase64(encryptedPayload);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    ciphertext.buffer as ArrayBuffer
  );
  const decoded = new TextDecoder().decode(plainBuffer);
  return JSON.parse(decoded) as T;
}

export async function exportKeyAsJwkString(key: CryptoKey): Promise<string> {
  const jwk = await crypto.subtle.exportKey("jwk", key);
  return JSON.stringify(jwk);
}

export async function importKeyFromJwkString(jwkStr: string): Promise<CryptoKey> {
  const jwk = JSON.parse(jwkStr) as JsonWebKey;
  return crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}
