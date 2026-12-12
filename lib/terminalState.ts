// 画面の状態と、その変え方(reducer)。音や時計などの副作用は components/Terminal.tsx 側で扱う。

import { FIRST_TURN, LOG_LIMIT, MAX_LEN, type AgentId } from "./config";
import { BACKSPACE } from "./keymap";

export interface Message {
  id: string;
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
  /** この画面の工作員。null なら 1 台で 2 人が交互に打つ(通信しない) */
  me: AgentId | null;
  /** 2 台で共有する状態の版番号。送信・手番の入れ替え・やり直しのたびに増える */
  rev: number;
  /** 今の版を作った側 */
  author: AgentId | null;
  /** 今の版が「テイクのやり直し」で作られた */
  reset: boolean;
}

/** 2 台のあいだで送り合う状態 */
export interface Snapshot {
  rev: number;
  author: AgentId | null;
  turn: AgentId;
  reset: boolean;
  messages: Omit<Message, "progress">[];
}

export const initialState = (me: AgentId | null): TermState => ({
  phase: "boot",
  bootLine: 0,
  turn: FIRST_TURN,
  draft: "",
  messages: [],
  me,
  rev: 0,
  author: null,
  reset: false,
});

export type Action =
  | { type: "bootStart" }
  | { type: "bootLine" }
  | { type: "bootDone" }
  | { type: "type"; ch: string }
  | { type: "send"; time: string }
  | { type: "tick"; amount: number }
  | { type: "switchTurn" }
  | { type: "clearDraft" }
  | { type: "reset" }
  | { type: "receive"; snapshot: Snapshot };

export const other = (a: AgentId): AgentId => (a === "A" ? "B" : "A");

export const decryptingMessage = (s: TermState) => s.messages.find((m) => m.progress < 1);

/** 今この画面から文字を打てるか */
export const canType = (s: TermState) =>
  s.phase === "main" && !decryptingMessage(s) && (s.me === null || s.me === s.turn);

export function toSnapshot(s: TermState): Snapshot {
  const dec = decryptingMessage(s);
  return {
    rev: s.rev,
    author: s.author,
    turn: dec ? other(dec.from) : s.turn,
    reset: s.reset,
    messages: s.messages.map(({ id, from, text, time }) => ({ id, from, text, time })),
  };
}

type Version = Pick<Snapshot, "rev" | "author">;

/** a の方が新しいか。同時に操作して版番号が並んだら、両方の画面で A 側を採用する */
export const isNewer = (a: Version, b: Version) =>
  a.rev > b.rev || (a.rev === b.rev && a.author === "A" && b.author !== "A");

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
      const rev = s.rev + 1;
      const msg: Message = { id: `${s.turn}-${rev}`, from: s.turn, text, time: a.time, progress: 0 };
      return {
        ...s,
        draft: "",
        rev,
        author: s.me,
        reset: false,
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
      if (decryptingMessage(s)) return s;
      return { ...s, turn: other(s.turn), draft: "", rev: s.rev + 1, author: s.me, reset: false };
    case "clearDraft":
      return { ...s, draft: "" };
    case "reset":
      return { ...initialState(s.me), rev: s.rev + 1, author: s.me, reset: true };

    case "receive": {
      const { rev, author, turn, reset, messages } = a.snapshot;
      if (!isNewer(a.snapshot, s)) return s;
      if (reset) return { ...initialState(s.me), rev, author, turn, reset };
      const last = messages[messages.length - 1];
      return {
        ...s,
        rev,
        author,
        turn,
        reset,
        draft: turn === s.me ? s.draft : "",
        // 解読の演出をするのは、届いたばかりの最後の 1 通だけ
        messages: messages.map((m) => {
          const fresh = m === last && turn === other(m.from);
          const known = s.messages.find((k) => k.id === m.id);
          return { ...m, progress: fresh ? (known?.progress ?? 0) : 1 };
        }),
      };
    }
  }
}
