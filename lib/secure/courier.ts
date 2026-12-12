// 伝令。フレームは届かないことがあるので、受け取りの返事が来るまで、次のフレームに載せ直す。
// 載せ直しても毎回別の鍵で暗号化されるので、外からは再送だと分からない。

import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { PAYLOAD_SIZE } from "./station";

export interface Letter {
  id: string;
  text: string;
  time: string; // HH:MM
}

export type CourierEvent =
  | { type: "letter"; letter: Letter }
  | { type: "delivered"; ids: string[] }
  | { type: "read"; id: string }
  | { type: "reset" };

/** id だけで text のないものは「テイクのやり直し」 */
type Item = Letter | { id: string };

const MAX_ITEMS = 6; // 1 フレームに載せる最大の通数
const MAX_ACKS = 12; // 2 フレーム分の受け取りを返す
const MAX_REMEMBERED = 2000;

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{12}$/.test(v);

export class Courier {
  typing = false;
  peerTyping = false;
  private outbox: Item[] = [];
  /** 受け取った ID。新しく受け取ったものほど後ろ */
  private received = new Set<string>();
  private lastRead: string | null = null;

  constructor(private maxLen: number) {}

  send(text: string, time: string): string {
    const id = bytesToHex(randomBytes(6));
    this.outbox.push({ id, text, time });
    return id;
  }

  /** やり直し。まだ届いていない分は取り消す */
  reset() {
    this.lastRead = null;
    this.outbox = [{ id: bytesToHex(randomBytes(6)) }];
  }

  markRead(id: string) {
    this.lastRead = id;
  }

  /** 次のフレームに載せる中身 */
  pack(): Uint8Array {
    const items = this.outbox.slice(0, MAX_ITEMS);
    const head = { a: [...this.received].slice(-MAX_ACKS), r: this.lastRead, t: this.typing };
    for (;;) {
      const bytes = utf8ToBytes(JSON.stringify({ ...head, m: items }));
      if (bytes.length <= PAYLOAD_SIZE) return bytes;
      items.pop();
    }
  }

  /** 相手のフレームの中身を読む */
  unpack(bytes: Uint8Array): CourierEvent[] {
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return [];
    }
    if (typeof p !== "object" || p === null) return [];
    const events: CourierEvent[] = [];
    this.peerTyping = p.t === true;

    const acks = new Set(Array.isArray(p.a) ? p.a.filter(isId) : []);
    const ids = this.outbox.filter((m) => acks.has(m.id)).map((m) => m.id);
    if (ids.length) {
      this.outbox = this.outbox.filter((m) => !acks.has(m.id));
      events.push({ type: "delivered", ids });
    }
    if (isId(p.r)) events.push({ type: "read", id: p.r });

    for (const m of Array.isArray(p.m) ? p.m.slice(0, MAX_ITEMS) : []) {
      if (typeof m !== "object" || m === null || !isId(m.id)) continue;
      const seen = this.received.delete(m.id); // 後ろに入れ直して、もう一度返事をする
      this.received.add(m.id);
      if (seen) continue;
      if (m.text === undefined) {
        this.lastRead = null;
        events.push({ type: "reset" });
      } else if (typeof m.text === "string" && m.text && m.text.length <= this.maxLen && /^\d\d:\d\d$/.test(m.time)) {
        events.push({ type: "letter", letter: { id: m.id, text: m.text, time: m.time } });
      }
    }
    for (const id of this.received) {
      if (this.received.size <= MAX_REMEMBERED) break;
      this.received.delete(id);
    }
    return events;
  }
}
