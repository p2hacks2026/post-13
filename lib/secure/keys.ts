// 受信者の鍵。受信側の端末で作り、ピアノ側の PC には「送るために必要な分」だけを 1 回渡す。
// 受信側は放送中に何も返さないので、鍵は先に渡しておく必要がある。

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";

export const LABEL = "spy-terminal/v2";

/** ピアノ側に渡す鍵。これだけでは放送を読めないが、ピアノになりすませるので、公開はしないこと */
export interface PianoKey {
  /** 受信者の X-Wing 公開鍵 */
  publicKey: Uint8Array;
  /** 2 台だけの秘密。本物のピアノからの放送だと確かめるのに使う */
  psk: Uint8Array;
}

/** 受信者の鍵。放送を読めるのは、これを持つ端末だけ */
export interface ReceiverKey extends PianoKey {
  secretKey: Uint8Array;
}

export interface ChannelKeys {
  /** Supabase のチャンネル名 */
  channel: string;
  /** すべてのフレームを包む、外側の鍵 */
  outer: Uint8Array;
}

const PSK = 32;
const SEED = xwing.lengths.seed!;
const PUBLIC = xwing.lengths.publicKey!;
const CHECK = 4;

export const newReceiverKey = (): ReceiverKey => fromSeed(randomBytes(SEED), randomBytes(PSK));

function fromSeed(seed: Uint8Array, psk: Uint8Array): ReceiverKey {
  const { publicKey, secretKey } = xwing.keygen(seed);
  return { publicKey, secretKey, psk };
}

export function channelKeys({ psk }: PianoKey): ChannelKeys {
  const derive = (info: string, len: number) => hkdf(sha256, psk, undefined, utf8ToBytes(`${LABEL}/${info}`), len);
  return { channel: bytesToHex(derive("channel", 16)), outer: derive("outer", 32) };
}

// 文字列にするときは、途中で切れたコピーに気づけるよう、検査用の 4 バイトを付ける
const check = (b: Uint8Array) => sha256(b).slice(0, CHECK);
const pack = (b: Uint8Array) =>
  btoa(String.fromCharCode(...concatBytes(b, check(b))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

function unpack(s: string, size: number): Uint8Array | null {
  try {
    const all = Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    if (all.length !== size + CHECK) return null;
    const body = all.slice(0, size);
    return check(body).every((v, i) => v === all[size + i]) ? body : null;
  } catch {
    return null;
  }
}

export const exportPianoKey = (k: PianoKey) => pack(concatBytes(k.psk, k.publicKey));
export function importPianoKey(s: string): PianoKey | null {
  const b = unpack(s, PSK + PUBLIC);
  return b && { psk: b.slice(0, PSK), publicKey: b.slice(PSK) };
}

/** 受信側の端末の中に保存する形。外に出さないこと */
export const exportReceiverKey = (k: ReceiverKey) => pack(concatBytes(k.psk, k.secretKey));
export function importReceiverKey(s: string): ReceiverKey | null {
  const b = unpack(s, PSK + SEED);
  return b && fromSeed(b.slice(PSK), b.slice(0, PSK));
}
