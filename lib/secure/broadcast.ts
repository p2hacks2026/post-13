// ピアノから受信側への一方通行の放送。
//   フレーム = 外側の鍵で [ 開始時刻 8 | 番号 4 | 包んだ共有秘密 1120 | 内側の鍵で [ 中身 ] ]
// 共有秘密を毎フレームに付けるので、受信側はどこから聴き始めても読める。

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { Chain } from "./chain";
import { BODY_SIZE, TAG, openPayload, sealPayload, unwrapFrame, wrapFrame } from "./frame";
import { LABEL, channelKeys, type PianoKey, type ReceiverKey } from "./keys";

const WRAPPED_AT = 12;
const HEADER_SIZE = WRAPPED_AT + xwing.lengths.cipherText!;
export const PAYLOAD = BODY_SIZE - HEADER_SIZE - TAG - 2;

/** 共有秘密を作り直すまでのフレーム数 */
export const EPOCH_FRAMES = 1200;

/** どこまで聴いたか */
export interface Mark {
  startedAt: number;
  n: number;
}

function startChain(key: PianoKey, shared: Uint8Array, startedAt: number, wrapped: Uint8Array): Chain {
  const label = utf8ToBytes(`${LABEL}/broadcast`);
  const time = new Uint8Array(8);
  new DataView(time.buffer).setFloat64(0, startedAt);
  const salt = sha256(concatBytes(label, time, key.publicKey, wrapped));
  // 共有秘密は公開鍵だけで作れてしまうので、psk を混ぜて偽の放送を防ぐ
  const chain = new Chain(hkdf(sha256, concatBytes(key.psk, shared), salt, label, 32));
  shared.fill(0);
  return chain;
}

export class Transmitter {
  private outer: Uint8Array;
  private startedAt: number;
  private wrapped!: Uint8Array;
  private chain!: Chain;

  /** lastStart: 前回の開始時刻。PC の時計が戻っていても、それより新しい時刻で始める */
  constructor(
    private key: PianoKey,
    now: number,
    lastStart = 0,
  ) {
    this.outer = channelKeys(key).outer;
    this.startedAt = lastStart;
    this.startEpoch(now);
  }

  get started() {
    return this.startedAt;
  }

  seal(payload: Uint8Array, now: number): Uint8Array {
    if (this.chain.n >= EPOCH_FRAMES) this.startEpoch(now);
    const header = new Uint8Array(HEADER_SIZE);
    const view = new DataView(header.buffer);
    view.setFloat64(0, this.startedAt);
    view.setUint32(8, this.chain.n);
    header.set(this.wrapped, WRAPPED_AT);

    const { messageKey, commit } = this.chain.peek(this.chain.n);
    const sealed = sealPayload(messageKey, header, payload, PAYLOAD);
    commit();
    return wrapFrame(this.outer, header, sealed);
  }

  private startEpoch(now: number) {
    this.startedAt = Math.max(now, this.startedAt + 1);
    const { cipherText, sharedSecret } = xwing.encapsulate(this.key.publicKey);
    this.wrapped = cipherText;
    this.chain = startChain(this.key, sharedSecret, this.startedAt, cipherText);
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

  /** 開けないフレームと、もう聴いたところより前のフレームは捨てる */
  open(frame: Uint8Array): Uint8Array | null {
    const body = unwrapFrame(this.outer, frame);
    if (!body) return null;
    const header = body.slice(0, HEADER_SIZE);
    const view = new DataView(header.buffer);
    const next = { startedAt: view.getFloat64(0), n: view.getUint32(8) };
    if (!this.isNew(next)) return null;

    const chain = this.chainFor(next.startedAt, header.slice(WRAPPED_AT));
    if (!chain) return null;
    const { messageKey, commit } = chain.peek(next.n);
    const payload = openPayload(messageKey, header, body.subarray(HEADER_SIZE));
    if (!payload) return null;
    commit();
    this.chain = chain;
    this.mark = next;
    return payload;
  }

  private isNew({ startedAt, n }: Mark) {
    if (n >= EPOCH_FRAMES) return false;
    return startedAt > this.mark.startedAt || (startedAt === this.mark.startedAt && n > this.mark.n);
  }

  private chainFor(startedAt: number, wrapped: Uint8Array): Chain | null {
    if (this.chain && startedAt === this.mark.startedAt) return this.chain;
    try {
      return startChain(this.key, xwing.decapsulate(wrapped, this.key.secretKey), startedAt, wrapped);
    } catch {
      return null;
    }
  }
}
