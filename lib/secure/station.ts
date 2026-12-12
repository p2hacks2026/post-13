// 乱数放送局。話すことの有無にかかわらず、いつも同じ大きさの、乱数にしか見えないフレームを作る。
//
//   外側: 部屋の鍵で AES-256-GCM。フレームの種類(鍵交換か、会話か、ダミーか)も隠す
//   内側: X-Wing(X25519 + ML-KEM-768)で交換した鍵から、1 フレームごとに新しい鍵を作って AES-256-GCM
//
// 鍵交換の流れ(どのフレームも外からは同じに見える):
//   B → A  IDLE   相手を待っている
//   A → B  HELLO  使い捨ての公開鍵
//   B → A  REPLY  公開鍵で包んだ共有秘密
//   以後は両方が DATA を送り続ける(話すことがなければ中身は空)
//
// このファイルは通信も時計も持たない。送受信は lib/link.ts が行う。

import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js";
import type { RoomKeys } from "./room";

export type Role = "A" | "B";

export const FRAME_SIZE = 1536;
const NONCE = 12;
const TAG = 16;
const BODY_SIZE = FRAME_SIZE - NONCE - TAG;
// 種類 1 + 役 1 + 開始時刻 8 + 自分の ID 16 + 相手の ID 16 + 番号 4
const HEADER_SIZE = 46;
/** 1 フレームで運べる本文の最大バイト数 */
export const PAYLOAD_SIZE = BODY_SIZE - HEADER_SIZE - TAG - 2;

const IDLE = 0;
const HELLO = 1;
const REPLY = 2;
const DATA = 3;

/** 届かなかったフレームの分だけ鍵を進める上限(1 秒 1 フレームで約 5 時間半) */
const MAX_SKIP = 20_000;
/** これだけ相手の声がなければ、別の端末に替わったとみなしてよい */
const PEER_TIMEOUT_MS = 10_000;

const NO_ID = new Uint8Array(16);
/** 内側の鍵は 1 回しか使わないので、nonce は固定でよい */
const ZERO_NONCE = new Uint8Array(NONCE);

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** 鍵を一方向に進める。進めたあとの鍵から、前の鍵は計算できない */
export class Chain {
  n = 0;
  constructor(private key: Uint8Array) {}

  /** n 番の鍵と、そのあとの鎖。この時点では自分を進めない */
  peek(n: number): { messageKey: Uint8Array; commit: () => void } {
    let key = this.key;
    for (let i = this.n; i < n; i++) key = hmac(sha256, key, Uint8Array.of(2));
    return {
      messageKey: hmac(sha256, key, Uint8Array.of(1)),
      commit: () => {
        this.key = hmac(sha256, key, Uint8Array.of(2));
        this.n = n + 1;
      },
    };
  }
}

interface Session {
  peerId: Uint8Array;
  tx: Chain;
  rx: Chain;
  code: string;
  /** 相手も同じ鍵を持っていると確かめられた(= 相手の DATA を開けた) */
  confirmed: boolean;
  /** B だけ: A に届くまで送り続ける返事 */
  reply?: Uint8Array;
}

export class Station {
  /** 同じ役の端末が後から開かれたので、こちらは送信をやめた */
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

  /** 2 人で読み合わせる数字。両方で同じなら、あいだに誰もいない */
  get code() {
    return this.session?.confirmed ? this.session.code : null;
  }

  /** 鍵交換を最初からやり直す */
  private restart(now: number) {
    this.session = null;
    this.id = randomBytes(16);
    this.startedAt = Math.max(now, this.startedAt + 1);
    if (this.role === "A") this.keys = xwing.keygen();
  }

  /** 次に送るフレームを作る。payload を載せられるのは鍵交換が済んでから */
  seal(payload: Uint8Array): Uint8Array {
    const s = this.session;
    if (s && !s.reply) {
      if (payload.length > PAYLOAD_SIZE) throw new Error("payload too long");
      const plain = new Uint8Array(PAYLOAD_SIZE + 2);
      new DataView(plain.buffer).setUint16(0, payload.length);
      plain.set(payload, 2);
      const header = this.header(DATA, s.peerId, s.tx.n);
      const { messageKey, commit } = s.tx.peek(s.tx.n);
      const sealed = gcm(messageKey, ZERO_NONCE, header).encrypt(plain);
      commit();
      messageKey.fill(0);
      return this.wrap(header, sealed);
    }
    if (s?.reply) return this.wrap(this.header(REPLY, s.peerId, 0), s.reply);
    if (this.role === "A") return this.wrap(this.header(HELLO, NO_ID, 0), this.keys!.publicKey);
    return this.wrap(this.header(IDLE, NO_ID, 0), new Uint8Array());
  }

  /** 届いたフレームを開く。本文が入っていれば返す。開けないものは黙って捨て、状態も変えない */
  open(frame: Uint8Array, now: number): Uint8Array | null {
    if (this.retired || frame.length !== FRAME_SIZE) return null;
    let body: Uint8Array;
    try {
      body = gcm(this.room.outer, frame.subarray(0, NONCE)).decrypt(frame.subarray(NONCE));
    } catch {
      return null;
    }
    const header = body.subarray(0, HEADER_SIZE);
    const rest = body.subarray(HEADER_SIZE);
    const view = new DataView(header.buffer, header.byteOffset, HEADER_SIZE);
    const type = header[0];
    const role = header[1] === 0 ? "A" : "B";
    const startedAt = view.getFloat64(2);
    const from = header.slice(10, 26);
    const to = header.subarray(26, 42);
    const n = view.getUint32(42);

    if (role === this.role) {
      // 同じ役の端末が 2 つある。後から開いた方に譲る
      if (startedAt > this.startedAt) this.retired = true;
      return null;
    }

    // 録音された古いフレームを流されても、今の相手と取り違えない
    const p = this.peer;
    const samePeer = p !== null && equal(p.id, from);
    if (p && !samePeer && startedAt <= p.startedAt && now - p.seen < PEER_TIMEOUT_MS) return null;

    if (type === DATA) {
      const payload = this.openData(header, rest, from, to, n, now);
      if (payload && this.peer) this.peer.seen = now;
      return payload;
    }

    this.peer = { id: from, startedAt, seen: now };
    if (this.role === "A") {
      if (type === REPLY && equal(to, this.id)) {
        if (!this.session) this.accept(rest.subarray(0, xwing.lengths.cipherText), from);
      } else if (this.session && !equal(this.session.peerId, from)) {
        this.restart(now); // 相手が開き直した
      }
    } else if (type === HELLO && !(this.session && equal(this.session.peerId, from))) {
      this.answer(rest.slice(0, xwing.lengths.publicKey), from);
    }
    return null;
  }

  private openData(header: Uint8Array, sealed: Uint8Array, from: Uint8Array, to: Uint8Array, n: number, now: number) {
    const s = this.session;
    if (!s || !equal(s.peerId, from) || !equal(to, this.id) || n < s.rx.n) return null;
    if (n - s.rx.n > MAX_SKIP) {
      this.restart(now);
      return null;
    }
    const { messageKey, commit } = s.rx.peek(n);
    try {
      const plain = gcm(messageKey, ZERO_NONCE, header).decrypt(sealed);
      commit(); // 開けたときだけ鍵を進める。偽物で鍵をずらされないため
      s.confirmed = true;
      s.reply = undefined;
      const len = new DataView(plain.buffer, plain.byteOffset).getUint16(0);
      return len <= PAYLOAD_SIZE ? plain.slice(2, 2 + len) : null;
    } catch {
      return null;
    } finally {
      messageKey.fill(0);
    }
  }

  /** B: 公開鍵を受け取り、共有秘密を包んで返す */
  private answer(publicKey: Uint8Array, peerId: Uint8Array) {
    try {
      const { cipherText, sharedSecret } = xwing.encapsulate(publicKey);
      this.session = this.agree(sharedSecret, peerId, this.id, publicKey, cipherText);
      this.session.reply = cipherText;
    } catch {
      // 壊れた公開鍵
    }
  }

  /** A: 返事から共有秘密を取り出す */
  private accept(cipherText: Uint8Array, peerId: Uint8Array) {
    const { publicKey, secretKey } = this.keys!;
    try {
      const sharedSecret = xwing.decapsulate(cipherText, secretKey);
      this.session = this.agree(sharedSecret, this.id, peerId, publicKey, cipherText);
      secretKey.fill(0); // 使い捨て。あとで端末を調べられても、この会話は解けない
    } catch {
      // 壊れた返事
    }
  }

  private agree(shared: Uint8Array, idA: Uint8Array, idB: Uint8Array, publicKey: Uint8Array, cipherText: Uint8Array): Session {
    // やりとりした内容すべてを鍵に結びつける。途中で 1 ビットでも変えられたら、鍵も照合コードも合わない
    const label = utf8ToBytes("spy-terminal/v1/session");
    const transcript = sha256(concatBytes(label, idA, idB, publicKey, cipherText));
    const okm = hkdf(sha256, concatBytes(this.room.psk, shared), transcript, label, 32 + 32 + 30);
    shared.fill(0);
    const aToB = new Chain(okm.slice(0, 32));
    const bToA = new Chain(okm.slice(32, 64));
    const code = Array.from({ length: 6 }, (_, i) => digits(okm.subarray(64 + i * 5, 69 + i * 5))).join(" ");
    okm.fill(0);
    const isA = this.role === "A";
    return { peerId: isA ? idB : idA, tx: isA ? aToB : bToA, rx: isA ? bToA : aToB, code, confirmed: false };
  }

  private header(type: number, to: Uint8Array, n: number): Uint8Array {
    const h = new Uint8Array(HEADER_SIZE);
    const view = new DataView(h.buffer);
    h[0] = type;
    h[1] = this.role === "A" ? 0 : 1;
    view.setFloat64(2, this.startedAt);
    h.set(this.id, 10);
    h.set(to, 26);
    view.setUint32(42, n);
    return h;
  }

  private wrap(header: Uint8Array, content: Uint8Array): Uint8Array {
    const body = new Uint8Array(BODY_SIZE); // 余りは 0。暗号化するので外からは見えない
    body.set(header);
    body.set(content, HEADER_SIZE);
    const nonce = randomBytes(NONCE);
    return concatBytes(nonce, gcm(this.room.outer, nonce).encrypt(body));
  }
}

/** 5 バイトを、乱数放送のような 5 桁の数字にする */
function digits(b: Uint8Array): string {
  let v = 0;
  for (const x of b.subarray(0, 5)) v = v * 256 + x;
  return String(v % 100_000).padStart(5, "0");
}

/** 実際に流れた暗号文の一部を、画面に出す数字にする */
export const frameDigits = (frame: Uint8Array, groups = 5) =>
  Array.from({ length: groups }, (_, i) => digits(frame.subarray(NONCE + i * 5, NONCE + i * 5 + 5))).join(" ");
