// 離れた 2 台をつなぐ通信(Supabase Realtime の Broadcast と Presence)。
// Broadcast は切断中の分が届かないので、差分ではなく「版番号つきのログ全体」を送り、
// つながるたびに互いの版を見せ合って、新しい方にそろえる。

import { createClient } from "@supabase/supabase-js";
import { LOG_LIMIT, MAX_LEN, type AgentId } from "./config";
import { isNewer, other, type Snapshot } from "./terminalState";

export interface LinkStatus {
  /** 自分が回線につながっている */
  connected: boolean;
  /** 相手がつながっている */
  peer: boolean;
  /** 同じ工作員で 2 か所以上から開いている */
  duplicate: boolean;
}

export const OFFLINE: LinkStatus = { connected: false, peer: false, duplicate: false };

export interface Link {
  send: (s: Snapshot) => void;
  close: () => void;
}

interface Options {
  room: string;
  me: AgentId;
  /** 今の自分の状態 */
  current: () => Snapshot;
  /** 自分より新しい状態が届いた */
  onSnapshot: (s: Snapshot) => void;
  onStatus: (s: LinkStatus) => void;
}

const EVENT = "state";

export function openLink({ room, me, current, onSnapshot, onStatus }: Options): Link {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("SUPABASE KEYS NOT SET (.env.local)");

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const channel = client.channel(`spy-terminal:${room}`, {
    config: { broadcast: { self: false }, presence: { key: me } },
  });

  let connected = false;
  let closed = false;

  const report = () => {
    if (closed) return;
    const here = channel.presenceState();
    onStatus({
      connected,
      peer: connected && (here[other(me)]?.length ?? 0) > 0,
      duplicate: connected && (here[me]?.length ?? 0) > 1,
    });
  };

  // つながっていないときは送らない。次につながったときに最新の状態を送る
  const send = (payload: Snapshot) => {
    if (connected) void channel.send({ type: "broadcast", event: EVENT, payload });
  };

  channel
    .on("broadcast", { event: EVENT }, ({ payload }) => {
      const theirs = parseSnapshot(payload);
      if (closed || !theirs) return;
      const mine = current();
      if (isNewer(theirs, mine)) onSnapshot(theirs);
      else if (isNewer(mine, theirs)) send(mine); // 相手が古いので教える
    })
    .on("presence", { event: "sync" }, report)
    .subscribe((status) => {
      if (closed) return;
      connected = status === "SUBSCRIBED"; // 再接続のたびにも呼ばれる
      if (connected) {
        void channel.track({});
        send(current());
      }
      report();
    });

  return {
    send,
    close: () => {
      closed = true;
      connected = false;
      void client.removeAllChannels();
    },
  };
}

const isAgent = (v: unknown): v is AgentId => v === "A" || v === "B";

/** 部屋の名前を知っていれば誰でも送れるので、形を確かめてから使う */
export function parseSnapshot(v: unknown): Snapshot | null {
  if (typeof v !== "object" || v === null) return null;
  const { rev, author, turn, reset, messages } = v as Record<string, unknown>;
  if (!Number.isSafeInteger(rev) || (rev as number) < 0) return null;
  if (!(author === null || isAgent(author)) || !isAgent(turn)) return null;
  if (!Array.isArray(messages) || messages.length > LOG_LIMIT) return null;

  const clean: Snapshot["messages"] = [];
  for (const m of messages) {
    if (typeof m !== "object" || m === null) return null;
    const { id, from, text, time } = m as Record<string, unknown>;
    if (typeof id !== "string" || id.length > 40 || !isAgent(from)) return null;
    if (typeof text !== "string" || !text || text.length > MAX_LEN) return null;
    if (typeof time !== "string" || !/^\d\d:\d\d$/.test(time)) return null;
    clean.push({ id, from, text, time });
  }
  return { rev: rev as number, author, turn, reset: reset === true, messages: clean };
}
