// 受信側の画面の状態と、その変え方(reducer)

import { LOG_LIMIT, RECEIVE_MAX_LEN } from "./config";
import { BACKSPACE, ENTER } from "./keymap";
import { RESET } from "./secure/keystroke";

/** 聞き逃した打鍵があったところに入れる印 */
export const GAP = "…";

export interface Letter {
  ch: string;
  /** 表示した時刻(performance.now)。しばらくは数字のまま見せる */
  at: number;
}

export interface Telegram {
  id: number;
  text: string;
  time: string; // HH:MM
}

export interface ReceiverState {
  /** いま届いている文 */
  live: Letter[];
  /** ENTER まで届いた。次の打鍵で新しい文になる */
  done: boolean;
  /** 最後に打鍵が届いた時刻 */
  lastAt: number;
  telegrams: Telegram[];
  nextId: number;
}

export const initialReceiver: ReceiverState = { live: [], done: false, lastAt: -Infinity, telegrams: [], nextId: 1 };

export type ReceiverAction = { type: "key"; ch: string; at: number; time: string } | { type: "gap"; at: number } | { type: "clear" };

export function receiverReducer(s: ReceiverState, a: ReceiverAction): ReceiverState {
  if (a.type === "clear" || (a.type === "key" && a.ch === RESET)) return { ...initialReceiver, nextId: s.nextId };

  const live = s.done ? [] : s.live;
  const next = { ...s, lastAt: a.at };
  if (a.type === "gap") return { ...next, done: false, live: [...live, { ch: GAP, at: a.at }] };

  if (a.ch === ENTER) {
    const text = live.map((l) => l.ch).join("").trim();
    if (!text) return s;
    const telegram = { id: s.nextId, text, time: a.time };
    return { ...next, done: true, nextId: s.nextId + 1, telegrams: [...s.telegrams, telegram].slice(-LOG_LIMIT) };
  }
  if (a.ch === BACKSPACE) return { ...next, done: false, live: live.slice(0, -1) };
  if (live.length >= RECEIVE_MAX_LEN || (a.ch === " " && live.length === 0)) return { ...next, done: false, live };
  return { ...next, done: false, live: [...live, { ch: a.ch.toUpperCase(), at: a.at }] };
}
