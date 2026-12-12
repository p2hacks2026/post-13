// 画面の状態と、その変え方(reducer)。音や時計、通信などの副作用は components/Terminal.tsx 側で扱う。

import { DECRYPT_BASE_MS, DECRYPT_PER_CHAR_MS, FIRST_TURN, LOG_LIMIT, MAX_LEN, type AgentId } from "./config";
import { BACKSPACE } from "./keymap";

export interface Message {
  id: string;
  from: AgentId;
  text: string;
  time: string; // HH:MM
  /** 解読の進み具合 0〜1。1 未満のあいだは解読中 */
  progress: number;
  /** 通信するときの、自分の文の届き具合 */
  delivery?: "sending" | "delivered" | "read";
}

export type Phase = "boot" | "booting" | "main";

export interface TermState {
  phase: Phase;
  bootLine: number;
  /** この画面の工作員。null なら 1 台で 2 人が交互に打つ(通信しない) */
  me: AgentId | null;
  /** 1 台で動かすときの手番。通信するときは使わない(いつでも打てる) */
  turn: AgentId;
  draft: string;
  messages: Message[];
}

export const initialState = (me: AgentId | null): TermState => ({
  phase: "boot",
  bootLine: 0,
  me,
  turn: FIRST_TURN,
  draft: "",
  messages: [],
});

export type Action =
  | { type: "bootStart" }
  | { type: "bootLine" }
  | { type: "bootDone" }
  | { type: "type"; ch: string }
  | { type: "send"; id: string; time: string }
  | { type: "receive"; id: string; text: string; time: string }
  | { type: "delivered"; ids: string[] }
  | { type: "read"; id: string }
  | { type: "tick"; ms: number }
  | { type: "switchTurn" }
  | { type: "clearDraft" }
  | { type: "reset" };

export const other = (a: AgentId): AgentId => (a === "A" ? "B" : "A");

export const decryptingMessage = (s: TermState) => s.messages.find((m) => m.progress < 1);

/** いま文字を打てるか。1 台で動かすときは、解読が終わって手番が移るまで待つ */
export const canType = (s: TermState) => s.phase === "main" && (s.me !== null || !decryptingMessage(s));

const add = (s: TermState, m: Message) => [...s.messages, m].slice(-LOG_LIMIT);

export function reducer(s: TermState, a: Action): TermState {
  switch (a.type) {
    case "bootStart":
      return s.phase === "boot" ? { ...s, phase: "booting", bootLine: 0 } : s;
    case "bootLine":
      return { ...s, bootLine: s.bootLine + 1 };
    case "bootDone":
      return { ...s, phase: "main" };

    case "type": {
      if (!canType(s)) return s;
      if (a.ch === BACKSPACE) return { ...s, draft: s.draft.slice(0, -1) };
      if (s.draft.length >= MAX_LEN) return s;
      if (a.ch === " " && (s.draft === "" || s.draft.endsWith(" "))) return s; // 空白の連続は入れない
      return { ...s, draft: s.draft + a.ch.toUpperCase() };
    }

    case "send": {
      const text = s.draft.trim();
      if (!canType(s) || !text) return s;
      const msg: Message =
        s.me === null
          ? { id: a.id, from: s.turn, text, time: a.time, progress: 0 }
          : { id: a.id, from: s.me, text, time: a.time, progress: 1, delivery: "sending" };
      return { ...s, draft: "", messages: add(s, msg) };
    }

    case "receive":
      if (s.me === null) return s;
      return { ...s, messages: add(s, { id: a.id, from: other(s.me), text: a.text, time: a.time, progress: 0 }) };

    case "delivered":
      return {
        ...s,
        messages: s.messages.map((m) =>
          m.delivery === "sending" && a.ids.includes(m.id) ? { ...m, delivery: "delivered" } : m,
        ),
      };

    case "read": {
      // 相手が読んだ最後の文より前は、すべて既読
      const last = s.messages.findIndex((m) => m.id === a.id);
      if (last < 0 || s.messages[last].delivery === "read") return s;
      return { ...s, messages: s.messages.map((m, i) => (i <= last && m.delivery ? { ...m, delivery: "read" } : m)) };
    }

    case "tick": {
      const messages = s.messages.map((m) =>
        m.progress < 1
          ? { ...m, progress: Math.min(1, m.progress + a.ms / (DECRYPT_BASE_MS + DECRYPT_PER_CHAR_MS * m.text.length)) }
          : m,
      );
      // 1 台で動かすときは、解読が終わったら、受け取った側の手番になる
      const dec = decryptingMessage(s);
      const done = s.me === null && dec && messages.every((m) => m.progress >= 1);
      return { ...s, messages, turn: done ? other(dec.from) : s.turn };
    }

    case "switchTurn":
      if (s.me !== null || decryptingMessage(s)) return s;
      return { ...s, turn: other(s.turn), draft: "" };
    case "clearDraft":
      return { ...s, draft: "" };
    case "reset":
      return initialState(s.me);
  }
}
