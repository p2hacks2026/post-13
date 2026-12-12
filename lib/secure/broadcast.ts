// 一方通行の乱数放送。ピアノ側(Transmitter)は流し続け、受信側(Receiver)は聴くだけで、何も返さない。
//
// フレームの形(いつも 1536 バイト。外からは乱数にしか見えない):
//   nonce 12 | 外側の鍵で AES-256-GCM [ 回の開始時刻 8 | 番号 4 | 包んだ共有秘密 1120 | 内側の鍵で AES-256-GCM [ 長さ 2 | 中身 ] ]
//
// 共有秘密は X-Wing(X25519 + ML-KEM-768)で、受信者の公開鍵に向けて包む。毎フレームに付けるので、
// 受信側はいつ聴き始めても、その 1 フレームだけで読み始められる。

import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { LABEL, channelKeys, type PianoKey, type ReceiverKey } from "./keys";
import { Chain, FRAME_SIZE } from "./station";

const NONCE = 12;
const TAG = 16;
const BODY = FRAME_SIZE - NONCE - TAG;
const WRAPPED = xwing.lengths.cipherText!;
const HEADER = 8 + 4 + WRAPPED;
/** 1 フレームで運べる中身の最大バイト数 */
export const PAYLOAD = BODY - HEADER - TAG - 2;

/** このフレーム数ごとに、共有秘密を新しく作り直す(0.5 秒間隔で 10 分) */
export const EPOCH_FRAMES = 1200;

/** 内側の鍵は 1 回しか使わないので、nonce は固定でよい */
const ZERO_NONCE = new Uint8Array(NONCE);

/** どこまで聴いたか。録音した古い放送を流し直されても、これより前は受け付けない */
export interface Mark {
  startedAt: number;
  n: number;
}

function chainFor(key: PianoKey, shared: Uint8Array, startedAt: number, wrapped: Uint8Array): Chain {
  const label = utf8ToBytes(`${LABEL}/broadcast`);
  const time = new Uint8Array(8);
  new DataView(time.buffer).setFloat64(0, startedAt);
  // 共有秘密だけなら、公開鍵を知る誰でも作れる。psk を混ぜて、本物のピアノにしか作れないようにする
  const ikm = concatBytes(key.psk, shared);
  const root = hkdf(sha256, ikm, sha256(concatBytes(label, time, key.publicKey, wrapped)), label, 32);
  ikm.fill(0);
  shared.fill(0);
  return new Chain(root);
}

export class Transmitter {
  private outer: Uint8Array;
  private startedAt: number;
  private wrapped!: Uint8Array;
  private chain!: Chain;

  /** lastStart: 前に使った開始時刻。時計が戻っても、必ずそれより新しくする */
  constructor(
    private key: PianoKey,
    now: number,
    lastStart = 0,
  ) {
    this.outer = channelKeys(key).outer;
    this.startedAt = lastStart;
    this.begin(now);
  }

  get started() {
    return this.startedAt;
  }

  private begin(now: number) {
    this.startedAt = Math.max(now, this.startedAt + 1);
    const { cipherText, sharedSecret } = xwing.encapsulate(this.key.publicKey);
    this.wrapped = cipherText;
    this.chain = chainFor(this.key, sharedSecret, this.startedAt, cipherText);
  }

  seal(payload: Uint8Array, now: number): Uint8Array {
    if (payload.length > PAYLOAD) throw new Error("payload too long");
    if (this.chain.n >= EPOCH_FRAMES) this.begin(now);
    const header = new Uint8Array(HEADER);
    const view = new DataView(header.buffer);
    view.setFloat64(0, this.startedAt);
    view.setUint32(8, this.chain.n);
    header.set(this.wrapped, 12);

    const plain = new Uint8Array(PAYLOAD + 2);
    new DataView(plain.buffer).setUint16(0, payload.length);
    plain.set(payload, 2);
    const { messageKey, commit } = this.chain.peek(this.chain.n);
    const sealed = gcm(messageKey, ZERO_NONCE, header).encrypt(plain);
    commit();
    messageKey.fill(0);

    const nonce = randomBytes(NONCE);
    return concatBytes(nonce, gcm(this.outer, nonce).encrypt(concatBytes(header, sealed)));
  }
}

export class Receiver {
  private outer: Uint8Array;
  private chain: Chain | null = null;

  constructor(
    private key: ReceiverKey,
    private mark: Mark = { startedAt: 0, n: -1 },
  ) {
    this.outer = channelKeys(key).outer;
  }

  get heard(): Mark {
    return this.mark;
  }

  /** 開けないもの・古いものは黙って捨て、状態も変えない */
  open(frame: Uint8Array): Uint8Array | null {
    if (frame.length !== FRAME_SIZE) return null;
    let messageKey: Uint8Array | undefined;
    try {
      const body = gcm(this.outer, frame.subarray(0, NONCE)).decrypt(frame.subarray(NONCE));
      const header = body.subarray(0, HEADER);
      const view = new DataView(header.buffer, header.byteOffset, HEADER);
      const startedAt = view.getFloat64(0);
      const n = view.getUint32(8);
      const same = startedAt === this.mark.startedAt;
      if (n >= EPOCH_FRAMES || !(startedAt > this.mark.startedAt || (same && n > this.mark.n))) return null;

      let chain = same ? this.chain : null;
      if (!chain) {
        const wrapped = header.slice(12);
        chain = chainFor(this.key, xwing.decapsulate(wrapped, this.key.secretKey), startedAt, wrapped);
      }
      const step = chain.peek(n);
      messageKey = step.messageKey;
      const plain = gcm(messageKey, ZERO_NONCE, header).decrypt(body.subarray(HEADER));
      step.commit(); // 開けたときだけ進める
      this.chain = chain;
      this.mark = { startedAt, n };
      const len = new DataView(plain.buffer, plain.byteOffset).getUint16(0);
      return len <= PAYLOAD ? plain.slice(2, 2 + len) : null;
    } catch {
      return null;
    } finally {
      messageKey?.fill(0);
    }
  }
}
