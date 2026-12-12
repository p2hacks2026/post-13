import { gcm } from "@noble/ciphers/aes.js";
import { concatBytes, randomBytes } from "@noble/hashes/utils.js";

export const FRAME_SIZE = 1536;
const NONCE = 12;
export const TAG = 16;
export const BODY_SIZE = FRAME_SIZE - NONCE - TAG;

// 内側の鍵は 1 回しか使わないので、nonce は固定でよい
const ZERO_NONCE = new Uint8Array(NONCE);

/** 中身の長さによらず、いつも FRAME_SIZE のフレームにする */
export function wrapFrame(key: Uint8Array, header: Uint8Array, content: Uint8Array): Uint8Array {
  const body = new Uint8Array(BODY_SIZE);
  body.set(header);
  body.set(content, header.length);
  const nonce = randomBytes(NONCE);
  return concatBytes(nonce, gcm(key, nonce).encrypt(body));
}

export function unwrapFrame(key: Uint8Array, frame: Uint8Array): Uint8Array | null {
  if (frame.length !== FRAME_SIZE) return null;
  try {
    return gcm(key, frame.subarray(0, NONCE)).decrypt(frame.subarray(NONCE));
  } catch {
    return null;
  }
}

/** messageKey は使い捨て。呼んだあとは消えている */
export function sealPayload(messageKey: Uint8Array, header: Uint8Array, payload: Uint8Array, capacity: number): Uint8Array {
  if (payload.length > capacity) throw new Error("payload too long");
  const plain = new Uint8Array(2 + capacity);
  new DataView(plain.buffer).setUint16(0, payload.length);
  plain.set(payload, 2);
  const sealed = gcm(messageKey, ZERO_NONCE, header).encrypt(plain);
  messageKey.fill(0);
  return sealed;
}

export function openPayload(messageKey: Uint8Array, header: Uint8Array, sealed: Uint8Array): Uint8Array | null {
  try {
    const plain = gcm(messageKey, ZERO_NONCE, header).decrypt(sealed);
    const length = new DataView(plain.buffer, plain.byteOffset).getUint16(0);
    return plain.slice(2, 2 + length);
  } catch {
    return null;
  } finally {
    messageKey.fill(0);
  }
}

/** 5 バイトごとに 5 桁の数字にする */
export function toDigits(bytes: Uint8Array, groups: number): string {
  return Array.from({ length: groups }, (_, i) => {
    const value = bytes.subarray(i * 5, i * 5 + 5).reduce((v, b) => v * 256 + b, 0);
    return String(value % 100_000).padStart(5, "0");
  }).join(" ");
}

/** 画面に流す数字。実際の暗号文から作る */
export const frameDigits = (frame: Uint8Array, groups = 5) => toDigits(frame.subarray(NONCE), groups);
