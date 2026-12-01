/**
 * 115 ProAPI M115 cryptographic codec (RSA-1024 raw + XOR key-schedule).
 *
 * Implements the exact client-side request/response cipher used by
 * `https://proapi.115.com/app/chrome/downurl` for original-quality 115 CDN
 * direct-link resolution (compatible with 115driver / emby2alist).
 *
 * Pure Node.js implementation using `node:crypto` and `BigInt` (zero external deps).
 */

import crypto from 'node:crypto';

const M115_RSA_N = BigInt(
  '0x8686980c0f5a24c4b9d43020cd2c22703ff3f450756529058b1cf88f09b86021' +
    '36477198a6e2683149659bd122c33592fdb5ad47944ad1ea4d36c6b172aad633' +
    '8c3bb6ac6227502d010993ac967d1aef00f0c8e038de2e4d3bc2ec368af2e9f1' +
    '0a6f1eda4f7262f136420c07c331b871bf139f74f3010e3c4fe57df3afb71683',
);

const M115_RSA_E = 0x10001n;
const M115_RSA_KEY_LEN = 128;
const M115_RSA_BLOCK_MAX = M115_RSA_KEY_LEN - 11; // 117 bytes

const XOR_KEY_SEED = Uint8Array.from([
  0xf0, 0xe5, 0x69, 0xae, 0xbf, 0xdc, 0xbf, 0x8a,
  0x1a, 0x45, 0xe8, 0xbe, 0x7d, 0xa6, 0x73, 0xb8,
  0xde, 0x8f, 0xe7, 0xc4, 0x45, 0xda, 0x86, 0xc4,
  0x9b, 0x64, 0x8b, 0x14, 0x6a, 0xb4, 0xf1, 0xaa,
  0x38, 0x01, 0x35, 0x9e, 0x26, 0x69, 0x2c, 0x86,
  0x00, 0x6b, 0x4f, 0xa5, 0x36, 0x34, 0x62, 0xa6,
  0x2a, 0x96, 0x68, 0x18, 0xf2, 0x4a, 0xfd, 0xbd,
  0x6b, 0x97, 0x8f, 0x4d, 0x8f, 0x89, 0x13, 0xb7,
  0x6c, 0x8e, 0x93, 0xed, 0x0e, 0x0d, 0x48, 0x3e,
  0xd7, 0x2f, 0x88, 0xd8, 0xfe, 0xfe, 0x7e, 0x86,
  0x50, 0x95, 0x4f, 0xd1, 0xeb, 0x83, 0x26, 0x34,
  0xdb, 0x66, 0x7b, 0x9c, 0x7e, 0x9d, 0x7a, 0x81,
  0x32, 0xea, 0xb6, 0x33, 0xde, 0x3a, 0xa9, 0x59,
  0x34, 0x66, 0x3b, 0xaa, 0xba, 0x81, 0x60, 0x48,
  0xb9, 0xd5, 0x81, 0x9c, 0xf8, 0x6c, 0x84, 0x77,
  0xff, 0x54, 0x78, 0x26, 0x5f, 0xbe, 0xe8, 0x1e,
  0x36, 0x9f, 0x34, 0x80, 0x5c, 0x45, 0x2c, 0x9b,
  0x76, 0xd5, 0x1b, 0x8f, 0xcc, 0xc3, 0xb8, 0xf5,
]);

const XOR_CLIENT_KEY = Uint8Array.from([
  0x78, 0x06, 0xad, 0x4c, 0x33, 0x86, 0x5d, 0x18, 0x4c, 0x01, 0x3f, 0x46,
]);

/** Modular exponentiation (base^exp mod mod) via binary exponentiation. */
export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 1n) return 0n;
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function bufferToBigInt(buf: Uint8Array): bigint {
  if (buf.length === 0) return 0n;
  return BigInt('0x' + Buffer.from(buf).toString('hex'));
}

function bigIntToBytes(n: bigint): Buffer {
  if (n <= 0n) return Buffer.alloc(0);
  let hex = n.toString(16);
  if (hex.length % 2 === 1) hex = '0' + hex;
  return Buffer.from(hex, 'hex');
}

function bigIntToFixedBytes(n: bigint, length: number): Buffer {
  const raw = bigIntToBytes(n);
  if (raw.length === length) return raw;
  if (raw.length > length) return raw.subarray(raw.length - length);
  const out = Buffer.alloc(length, 0);
  raw.copy(out, length - raw.length);
  return out;
}

/** Generate a 16-byte random M115 session key. */
export function m115GenerateKey(): Buffer {
  return crypto.randomBytes(16);
}

/** Derive a `size`-byte XOR key from a 16-byte seed. */
export function xorDeriveKey(seed: Uint8Array, size: number): Buffer {
  const key = Buffer.alloc(size);
  for (let i = 0; i < size; i++) {
    key[i] = ((seed[i] + XOR_KEY_SEED[size * i]) & 0xff) ^ XOR_KEY_SEED[size * (size - i - 1)];
  }
  return key;
}

/** In-place 115 XOR transform matching SheltonZhu/115driver `xorTransform`. */
export function xorTransform(data: Buffer, key: Uint8Array): void {
  const mod = data.length % 4;
  if (mod > 0) {
    for (let i = 0; i < mod; i++) {
      data[i] ^= key[i % key.length];
    }
  }
  for (let i = mod; i < data.length; i++) {
    data[i] ^= key[(i - mod) % key.length];
  }
}

/** Raw 1024-bit RSA encrypt with PKCS#1 v1.5 block-type-2 non-zero padding. */
export function m115RsaEncrypt(input: Buffer): Buffer {
  const blocks: Buffer[] = [];
  let offset = 0;
  while (offset < input.length) {
    const chunkLen = Math.min(M115_RSA_BLOCK_MAX, input.length - offset);
    const chunk = input.subarray(offset, offset + chunkLen);
    offset += chunkLen;

    const padLen = M115_RSA_KEY_LEN - chunkLen - 3;
    const block = Buffer.alloc(M115_RSA_KEY_LEN);
    block[0] = 0x00;
    block[1] = 0x02;
    const randBytes = crypto.randomBytes(padLen);
    for (let i = 0; i < padLen; i++) {
      block[2 + i] = (randBytes[i] % 0xff) + 0x01;
    }
    block[2 + padLen] = 0x00;
    chunk.copy(block, 3 + padLen);

    const encrypted = modPow(bufferToBigInt(block), M115_RSA_E, M115_RSA_N);
    blocks.push(bigIntToFixedBytes(encrypted, M115_RSA_KEY_LEN));
  }
  return Buffer.concat(blocks);
}

/**
 * Raw 1024-bit RSA decrypt using public exponent E (115 server encrypts response
 * blocks with its private exponent D, so client recovers plaintext via E).
 */
export function m115RsaDecrypt(input: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < input.length) {
    const blockLen = Math.min(M115_RSA_KEY_LEN, input.length - offset);
    const block = input.subarray(offset, offset + blockLen);
    offset += blockLen;

    const plainInt = modPow(bufferToBigInt(block), M115_RSA_E, M115_RSA_N);
    const plainBytes = bigIntToBytes(plainInt);
    // bigIntToBytes strips leading 0x00; find the 0x00 separator after padding
    let sep = -1;
    for (let i = 1; i < plainBytes.length; i++) {
      if (plainBytes[i] === 0x00) {
        sep = i;
        break;
      }
    }
    if (sep >= 0 && sep + 1 <= plainBytes.length) {
      chunks.push(plainBytes.subarray(sep + 1));
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Encode plaintext request JSON for `proapi.115.com/app/chrome/downurl`.
 * Returns Base64-encoded ciphertext ready to send as form field `data`.
 */
export function m115Encode(input: Buffer, key: Buffer): string {
  if (key.length < 16) {
    throw new Error('M115 key must be 16 bytes');
  }
  const buf = Buffer.alloc(16 + input.length);
  key.copy(buf, 0, 0, 16);
  input.copy(buf, 16);

  const payload = buf.subarray(16);
  xorTransform(payload, xorDeriveKey(key, 4));
  payload.reverse();
  xorTransform(payload, XOR_CLIENT_KEY);

  return m115RsaEncrypt(buf).toString('base64');
}

/**
 * Decode Base64 `data` field returned by `proapi.115.com/app/chrome/downurl`.
 * Returns UTF-8 JSON plaintext Buffer.
 */
export function m115Decode(inputB64: string, key: Buffer): Buffer {
  if (key.length < 16) {
    throw new Error('M115 key must be 16 bytes');
  }
  const rawCipher = Buffer.from(inputB64, 'base64');
  const data = m115RsaDecrypt(rawCipher);
  if (data.length < 16) {
    throw new Error(`M115 decoded payload too short (${data.length} bytes)`);
  }
  const serverKey = data.subarray(0, 16);
  const out = Buffer.from(data.subarray(16));

  xorTransform(out, xorDeriveKey(serverKey, 12));
  out.reverse();
  xorTransform(out, xorDeriveKey(key, 4));

  return out;
}
