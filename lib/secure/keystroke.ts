// 打鍵の中継。受信側は返事をしないので、毎フレームに最近の打鍵を全部載せ、
// 受信側は通し番号を見て、まだ知らない分だけを拾う。

import { randomBytes } from "@noble/hashes/utils.js";
import { PAYLOAD } from "./broadcast";

/** やり直し。打鍵と同じ列に並べて順番を守る */
export const RESET = "\x12";

// ID 4 | 現在時刻 4 | 打鍵の総数 4 | 載せた数 1 | (文字 1 | 何 10 ミリ秒前か 2) × 載せた数
const HEAD = 13;
const ITEM = 3;
export const WINDOW = Math.min(255, Math.floor((PAYLOAD - HEAD) / ITEM));

const isKey = (ch: string) => /^[a-z0-9?!,.\- \n\b\x12]$/.test(ch);

export class KeyLog {
  private id = randomBytes(4);
  private total = 0;
  private recent: { ch: string; t: number }[] = [];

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
      const at = HEAD + i * ITEM;
      const ago = Math.round((now - t) / 10);
      out[at] = ch.charCodeAt(0);
      view.setUint16(at + 1, Math.min(0xffff, Math.max(0, ago)));
    });
    return out;
  }
}

export type Heard = { type: "key"; ch: string; at: number } | { type: "gap" };

export class KeyReader {
  private id = "";
  private next = 0;
  /** 受信側と送信側の時計の差。いちばん早く届いたフレームに合わせる */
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
      this.id = id;
      this.next = 0;
      this.offset = Infinity;
    }
    this.offset = Math.min(this.offset, receivedAt - now);

    const first = total - count;
    const heard: Heard[] = first > this.next ? [{ type: "gap" }] : [];
    for (let i = Math.max(0, this.next - first); i < count; i++) {
      const at = HEAD + i * ITEM;
      const ch = String.fromCharCode(bytes[at]);
      if (isKey(ch)) heard.push({ type: "key", ch, at: now - view.getUint16(at + 1) * 10 + this.offset });
    }
    this.next = Math.max(this.next, total);
    return heard;
  }
}
