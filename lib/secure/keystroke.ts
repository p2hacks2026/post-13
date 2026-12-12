// 打鍵の中継。受信側は返事をしないので、取りこぼしても困らないように、
// 毎フレームに「最近の打鍵」をまとめて載せ直す。受信側は番号を見て、まだ知らない分だけを拾う。
// 打った時刻も載せるので、フレームの間隔より細かい、弾いたとおりのリズムを再現できる。

import { randomBytes } from "@noble/hashes/utils.js";
import { PAYLOAD } from "./broadcast";

/** テイクのやり直し。文字ではないが、打鍵と同じ列に並べて順番を守る */
export const RESET = "\x12";

const HEAD = 4 + 4 + 4 + 1; // 放送の ID / 今の時刻 / これまでの打鍵数 / 載せる数
const ITEM = 1 + 2; // 文字 / 何 10 ミリ秒前か
/** 1 フレームに載せる打鍵の数。これだけ打つあいだ聞こえなかったときだけ、抜けが出る */
export const WINDOW = Math.min(255, Math.floor((PAYLOAD - HEAD) / ITEM));

const isKey = (ch: string) => /^[a-z0-9?!,.\- \n\b\x12]$/.test(ch);

export class KeyLog {
  private id = randomBytes(4);
  private total = 0;
  private recent: { ch: string; t: number }[] = [];

  /** t: 送信側の時計(ミリ秒)。pack と同じ時計を使う */
  press(ch: string, t: number) {
    if (!isKey(ch)) return;
    this.total++;
    this.recent.push({ ch, t });
    if (this.recent.length > WINDOW) this.recent.shift();
  }

  pack(now: number): Uint8Array {
    const out = new Uint8Array(HEAD + this.recent.length * ITEM);
    const view = new DataView(out.buffer);
    out.set(this.id);
    view.setUint32(4, now);
    view.setUint32(8, this.total);
    out[12] = this.recent.length;
    this.recent.forEach(({ ch, t }, i) => {
      out[HEAD + i * ITEM] = ch.charCodeAt(0);
      view.setUint16(HEAD + i * ITEM + 1, Math.min(0xffff, Math.max(0, Math.round((now - t) / 10))));
    });
    return out;
  }
}

export type Heard =
  /** at: 受信側の時計で、打鍵が起きた時刻(通信の遅れは含まない) */
  | { type: "key"; ch: string; at: number }
  /** 聞き逃した打鍵がある */
  | { type: "gap" };

export class KeyReader {
  private id = "";
  private next = 0;
  /** 受信側の時計 − 送信側の時計。いちばん早く届いたフレームを基準にする */
  private offset = Infinity;

  unpack(bytes: Uint8Array, receivedAt: number): Heard[] {
    if (bytes.length < HEAD) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const id = bytes.subarray(0, 4).join();
    const now = view.getUint32(4);
    const total = view.getUint32(8);
    const count = bytes[12];
    if (bytes.length !== HEAD + count * ITEM || count > total) return [];

    if (id !== this.id) {
      // ピアノ側のページが開き直された
      this.id = id;
      this.next = 0;
      this.offset = Infinity;
    }
    this.offset = Math.min(this.offset, receivedAt - now);

    const heard: Heard[] = [];
    const first = total - count;
    if (first > this.next) heard.push({ type: "gap" });
    for (let i = Math.max(0, this.next - first); i < count; i++) {
      const ch = String.fromCharCode(bytes[HEAD + i * ITEM]);
      const ago = view.getUint16(HEAD + i * ITEM + 1) * 10;
      if (isKey(ch)) heard.push({ type: "key", ch, at: now - ago + this.offset });
    }
    this.next = Math.max(this.next, total);
    return heard;
  }
}
