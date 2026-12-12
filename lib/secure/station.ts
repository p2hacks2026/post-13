// 双方向のチャット(/chat)の暗号。
//   B → A  IDLE   待機中
//   A → B  HELLO  使い捨ての公開鍵
//   B → A  REPLY  包んだ共有秘密
//   以後は両方が DATA を流し続ける

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import { Chain } from "./chain";
import { BODY_SIZE, TAG, openPayload, sealPayload, toDigits, unwrapFrame, wrapFrame } from "./frame";
import type { RoomKeys } from "./room";

export type Role = "A" | "B";

const IDLE = 0;
const HELLO = 1;
const REPLY = 2;
const DATA = 3;

// 種類 1 + 役 1 + 開始時刻 8 + 自分の ID 16 + 相手の ID 16 + 番号 4
const HEADER_SIZE = 46;
export const PAYLOAD_SIZE = BODY_SIZE - HEADER_SIZE - TAG - 2;

const MAX_SKIP = 20_000;
const PEER_TIMEOUT_MS = 10_000;
const NO_ID = new Uint8Array(16);
const LABEL = utf8ToBytes("spy-terminal/v1/session");

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

interface Header {
  type: number;
  role: Role;
  startedAt: number;
  from: Uint8Array;
  to: Uint8Array;
  n: number;
}

function writeHeader(h: Header): Uint8Array {
  const bytes = new Uint8Array(HEADER_SIZE);
  const view = new DataView(bytes.buffer);
  bytes[0] = h.type;
  bytes[1] = h.role === "A" ? 0 : 1;
  view.setFloat64(2, h.startedAt);
  bytes.set(h.from, 10);
  bytes.set(h.to, 26);
  view.setUint32(42, h.n);
  return bytes;
}

function readHeader(bytes: Uint8Array): Header {
  const view = new DataView(bytes.buffer, bytes.byteOffset, HEADER_SIZE);
  return {
    type: bytes[0],
    role: bytes[1] === 0 ? "A" : "B",
    startedAt: view.getFloat64(2),
    from: bytes.slice(10, 26),
    to: bytes.slice(26, 42),
    n: view.getUint32(42),
  };
}

interface Session {
  peerId: Uint8Array;
  tx: Chain;
  rx: Chain;
  code: string;
  /** 相手の DATA を開けた = 相手も同じ鍵を持っている */
  confirmed: boolean;
  /** B が、A に届くまで送り続ける返事 */
  reply?: Uint8Array;
}

export class Station {
  /** 同じ役の端末が後から開かれ、こちらは止まった */
  retired = false;
  private id!: Uint8Array;
  private startedAt = 0;
  private keys?: { publicKey: Uint8Array; secretKey: Uint8Array };
  private session: Session | null = null;
  private peer: { id: Uint8Array; startedAt: number; seen: number } | null = null;

  constructor(
    private room: RoomKeys,
    private role: Role,
    now: number,
  ) {
    this.restart(now);
  }

  get secure() {
    return this.session?.confirmed ?? false;
  }

  get code() {
    return this.session?.confirmed ? this.session.code : null;
  }

  seal(payload: Uint8Array): Uint8Array {
    const s = this.session;
    if (s?.reply) return this.frame(REPLY, s.peerId, s.reply);
    if (!s) return this.role === "A" ? this.frame(HELLO, NO_ID, this.keys!.publicKey) : this.frame(IDLE, NO_ID);

    const header = this.header(DATA, s.peerId, s.tx.n);
    const { messageKey, commit } = s.tx.peek(s.tx.n);
    const sealed = sealPayload(messageKey, header, payload, PAYLOAD_SIZE);
    commit();
    return wrapFrame(this.room.outer, header, sealed);
  }

  /** 開けないフレームは捨て、状態も変えない */
  open(frame: Uint8Array, now: number): Uint8Array | null {
    const body = this.retired ? null : unwrapFrame(this.room.outer, frame);
    if (!body) return null;
    const rawHeader = body.subarray(0, HEADER_SIZE);
    const content = body.subarray(HEADER_SIZE);
    const h = readHeader(rawHeader);

    if (h.role === this.role) {
      if (h.startedAt > this.startedAt) this.retired = true;
      return null;
    }
    if (this.isReplay(h, now)) return null;
    if (h.type === DATA) return this.openData(h, rawHeader, content, now);

    this.peer = { id: h.from, startedAt: h.startedAt, seen: now };
    this.handshake(h, content, now);
    return null;
  }

  /** 今の相手が聞こえているあいだに、それより古い相手のフレームが来たら録音とみなす */
  private isReplay(h: Header, now: number) {
    const p = this.peer;
    return p !== null && !equal(p.id, h.from) && h.startedAt <= p.startedAt && now - p.seen < PEER_TIMEOUT_MS;
  }

  private restart(now: number) {
    this.session = null;
    this.id = randomBytes(16);
    this.startedAt = Math.max(now, this.startedAt + 1);
    if (this.role === "A") this.keys = xwing.keygen();
  }

  private handshake(h: Header, content: Uint8Array, now: number) {
    const known = this.session !== null && equal(this.session.peerId, h.from);
    if (this.role === "B") {
      if (h.type === HELLO && !known) this.answer(content.slice(0, xwing.lengths.publicKey), h.from);
      return;
    }
    if (h.type === REPLY && equal(h.to, this.id)) {
      if (!this.session) this.accept(content.subarray(0, xwing.lengths.cipherText), h.from);
    } else if (this.session && !known) {
      this.restart(now);
    }
  }

  private openData(h: Header, rawHeader: Uint8Array, sealed: Uint8Array, now: number) {
    const s = this.session;
    if (!s || !equal(s.peerId, h.from) || !equal(h.to, this.id) || h.n < s.rx.n) return null;
    if (h.n - s.rx.n > MAX_SKIP) {
      this.restart(now);
      return null;
    }
    const { messageKey, commit } = s.rx.peek(h.n);
    const payload = openPayload(messageKey, rawHeader, sealed);
    if (!payload) return null;
    commit();
    s.confirmed = true;
    s.reply = undefined;
    if (this.peer) this.peer.seen = now;
    return payload;
  }

  private answer(publicKey: Uint8Array, peerId: Uint8Array) {
    try {
      const { cipherText, sharedSecret } = xwing.encapsulate(publicKey);
      this.session = this.agree(sharedSecret, peerId, publicKey, cipherText);
      this.session.reply = cipherText;
    } catch {
      // 壊れた公開鍵
    }
  }

  private accept(cipherText: Uint8Array, peerId: Uint8Array) {
    const { publicKey, secretKey } = this.keys!;
    try {
      this.session = this.agree(xwing.decapsulate(cipherText, secretKey), peerId, publicKey, cipherText);
      secretKey.fill(0);
    } catch {
      // 壊れた返事
    }
  }

  private agree(shared: Uint8Array, peerId: Uint8Array, publicKey: Uint8Array, cipherText: Uint8Array): Session {
    const isA = this.role === "A";
    const ids = isA ? [this.id, peerId] : [peerId, this.id];
    const transcript = sha256(concatBytes(LABEL, ...ids, publicKey, cipherText));
    const okm = hkdf(sha256, concatBytes(this.room.psk, shared), transcript, LABEL, 94);
    const aToB = new Chain(okm.slice(0, 32));
    const bToA = new Chain(okm.slice(32, 64));
    const code = toDigits(okm.subarray(64), 6);
    shared.fill(0);
    okm.fill(0);
    return { peerId, tx: isA ? aToB : bToA, rx: isA ? bToA : aToB, code, confirmed: false };
  }

  private header(type: number, to: Uint8Array, n = 0) {
    return writeHeader({ type, role: this.role, startedAt: this.startedAt, from: this.id, to, n });
  }

  private frame(type: number, to: Uint8Array, content: Uint8Array = new Uint8Array()) {
    return wrapFrame(this.room.outer, this.header(type, to), content);
  }
}
