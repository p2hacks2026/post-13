// チャットの文を運ぶ。返事が来るまで載せ直し、照合が済むまでは何も渡さない。

import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { PAYLOAD_SIZE } from "./station";

export interface Letter {
  id: string;
  text: string;
  time: string;
}

export type CourierEvent =
  | { type: "letter"; letter: Letter }
  | { type: "delivered"; ids: string[] }
  | { type: "read"; id: string }
  | { type: "reset" };

/** text がなければ「やり直し」の合図 */
type Item = Letter | { id: string };

const MAX_ITEMS = 6;
const MAX_ACKS = 12;
const MAX_REMEMBERED = 2000;

const newId = () => bytesToHex(randomBytes(6));
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{12}$/.test(v);

function parse(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === "object" ? (value as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
}

export class Courier {
  verified = false;
  peerVerified = false;
  typing = false;
  peerTyping = false;
  private outbox: Item[] = [];
  private received = new Set<string>();
  private lastRead: string | null = null;

  constructor(private maxLen: number) {}

  get open() {
    return this.verified && this.peerVerified;
  }

  send(text: string, time: string): string {
    const id = newId();
    this.outbox.push({ id, text, time });
    return id;
  }

  reset() {
    this.lastRead = null;
    this.outbox = this.open ? [{ id: newId() }] : [];
  }

  markRead(id: string) {
    this.lastRead = id;
  }

  pack(): Uint8Array {
    if (!this.open) return utf8ToBytes(JSON.stringify({ v: this.verified }));
    const head = { v: true, a: [...this.received].slice(-MAX_ACKS), r: this.lastRead, t: this.typing };
    const items = this.outbox.slice(0, MAX_ITEMS);
    for (;;) {
      const bytes = utf8ToBytes(JSON.stringify({ ...head, m: items }));
      if (bytes.length <= PAYLOAD_SIZE) return bytes;
      items.pop();
    }
  }

  unpack(bytes: Uint8Array): CourierEvent[] {
    const p = parse(bytes);
    if (!p) return [];
    this.peerVerified = p.v === true;
    this.peerTyping = this.open && p.t === true;
    if (!this.open) return [];

    const events = this.takeAcks(p.a);
    if (isId(p.r)) events.push({ type: "read", id: p.r });
    if (Array.isArray(p.m)) events.push(...p.m.slice(0, MAX_ITEMS).flatMap((m) => this.takeItem(m)));
    this.forgetOld();
    return events;
  }

  private takeAcks(value: unknown): CourierEvent[] {
    const acks = new Set(Array.isArray(value) ? value.filter(isId) : []);
    const ids = this.outbox.filter((m) => acks.has(m.id)).map((m) => m.id);
    if (!ids.length) return [];
    this.outbox = this.outbox.filter((m) => !acks.has(m.id));
    return [{ type: "delivered", ids }];
  }

  private takeItem(m: unknown): CourierEvent[] {
    if (typeof m !== "object" || m === null) return [];
    const { id, text, time } = m as Record<string, unknown>;
    if (!isId(id)) return [];

    // 再送なら、末尾に入れ直してもう一度返事をする
    const seen = this.received.delete(id);
    this.received.add(id);
    if (seen) return [];

    if (text === undefined) {
      this.lastRead = null;
      return [{ type: "reset" }];
    }
    const validText = typeof text === "string" && text !== "" && text.length <= this.maxLen;
    if (!validText || typeof time !== "string" || !/^\d\d:\d\d$/.test(time)) return [];
    return [{ type: "letter", letter: { id, text, time } }];
  }

  private forgetOld() {
    for (const id of this.received) {
      if (this.received.size <= MAX_REMEMBERED) return;
      this.received.delete(id);
    }
  }
}
