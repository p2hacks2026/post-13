import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { fromBase64Url, toBase64Url } from "./base64url";

export const LABEL = "spy-terminal/v2";

const PSK_SIZE = 32;
const CHECK_SIZE = 4;
const SEED_SIZE = xwing.lengths.seed!;
const PUBLIC_KEY_SIZE = xwing.lengths.publicKey!;

/** ピアノ側に渡す鍵。放送は読めないが、ピアノになりすませるので公開はしない */
export interface PianoKey {
  publicKey: Uint8Array;
  psk: Uint8Array;
}

/** 受信側の鍵。放送を読めるのはこれだけ */
export interface ReceiverKey extends PianoKey {
  secretKey: Uint8Array;
}

function fromSeed(seed: Uint8Array, psk: Uint8Array): ReceiverKey {
  const { publicKey, secretKey } = xwing.keygen(seed);
  return { publicKey, secretKey, psk };
}

export const newReceiverKey = () => fromSeed(randomBytes(SEED_SIZE), randomBytes(PSK_SIZE));

export function channelKeys({ psk }: PianoKey) {
  const derive = (info: string, size: number) => hkdf(sha256, psk, undefined, utf8ToBytes(`${LABEL}/${info}`), size);
  return { channel: bytesToHex(derive("channel", 16)), outer: derive("outer", 32) };
}

// 途中で切れたコピーに気づけるよう、末尾に検査用の 4 バイトを付ける
const checksum = (body: Uint8Array) => sha256(body).slice(0, CHECK_SIZE);

const exportBytes = (body: Uint8Array) => toBase64Url(concatBytes(body, checksum(body)));

function importBytes(s: string, size: number): Uint8Array | null {
  try {
    const bytes = fromBase64Url(s);
    const body = bytes.slice(0, size);
    const valid = bytes.length === size + CHECK_SIZE && checksum(body).every((v, i) => v === bytes[size + i]);
    return valid ? body : null;
  } catch {
    return null;
  }
}

export const exportPianoKey = (k: PianoKey) => exportBytes(concatBytes(k.psk, k.publicKey));

export function importPianoKey(s: string): PianoKey | null {
  const body = importBytes(s, PSK_SIZE + PUBLIC_KEY_SIZE);
  return body && { psk: body.slice(0, PSK_SIZE), publicKey: body.slice(PSK_SIZE) };
}

export const exportReceiverKey = (k: ReceiverKey) => exportBytes(concatBytes(k.psk, k.secretKey));

export function importReceiverKey(s: string): ReceiverKey | null {
  const body = importBytes(s, PSK_SIZE + SEED_SIZE);
  return body && fromSeed(body.slice(PSK_SIZE), body.slice(0, PSK_SIZE));
}
