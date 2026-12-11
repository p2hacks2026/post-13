// 画面の状態と、その変え方(reducer)。音や時計などの副作用は components/Terminal.tsx 側で扱う。

import { FIRST_TURN, LOG_LIMIT, MAX_LEN, type AgentId } from "./config";
import { BACKSPACE } from "./keymap";

export interface Message {
  id: number;
  from: AgentId;
  text: string;
  time: string; // HH:MM
  /** 解読の進み具合 0〜1。1 未満のあいだは解読中 */
  progress: number;
}

export type Phase = "boot" | "booting" | "main";

export interface TermState {
  phase: Phase;
  bootLine: number;
  turn: AgentId;
  draft: string;
  messages: Message[];
  nextId: number;
}

export const initialState: TermState = {
  phase: "boot",
  bootLine: 0,
  turn: FIRST_TURN,
  draft: "",
  messages: [],
  nextId: 1,
};

export type Action =
  | { type: "bootStart" }
  | { type: "bootLine" }
  | { type: "bootDone" }
  | { type: "type"; ch: string }
  | { type: "send"; time: string }
  | { type: "tick"; amount: number }
  | { type: "switchTurn" }
  | { type: "clearDraft" }
  | { type: "reset" };

export const other = (a: AgentId): AgentId => (a === "A" ? "B" : "A");

export const decryptingMessage = (s: TermState) => s.messages.find((m) => m.progress < 1);

export function reducer(s: TermState, a: Action): TermState {
  switch (a.type) {
    case "bootStart":
      return s.phase === "boot" ? { ...s, phase: "booting", bootLine: 0 } : s;
    case "bootLine":
      return { ...s, bootLine: s.bootLine + 1 };
    case "bootDone":
      return { ...s, phase: "main" };

    case "type": {
      if (s.phase !== "main" || decryptingMessage(s)) return s;
      if (a.ch === BACKSPACE) return { ...s, draft: s.draft.slice(0, -1) };
      if (s.draft.length >= MAX_LEN) return s;
      if (a.ch === " " && (s.draft === "" || s.draft.endsWith(" "))) return s; // 空白の連続は入れない
      return { ...s, draft: s.draft + a.ch.toUpperCase() };
    }

    case "send": {
      const text = s.draft.trim();
      if (s.phase !== "main" || !text || decryptingMessage(s)) return s;
      const msg: Message = { id: s.nextId, from: s.turn, text, time: a.time, progress: 0 };
      return {
        ...s,
        draft: "",
        nextId: s.nextId + 1,
        messages: [...s.messages, msg].slice(-LOG_LIMIT),
      };
    }

    case "tick": {
      const dec = decryptingMessage(s);
      if (!dec) return s;
      const progress = Math.min(1, dec.progress + a.amount);
      return {
        ...s,
        // 解読が終わったら、受け取った側の手番になる
        turn: progress >= 1 ? other(dec.from) : s.turn,
        messages: s.messages.map((m) => (m.id === dec.id ? { ...m, progress } : m)),
      };
    }

    case "switchTurn":
      return decryptingMessage(s) ? s : { ...s, turn: other(s.turn), draft: "" };
    case "clearDraft":
      return { ...s, draft: "" };
    case "reset":
      return initialState;
  }
}
