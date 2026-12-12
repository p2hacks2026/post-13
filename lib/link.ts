// 離れた 2 台をつなぐ通信。1 秒に 1 回、必ず 1 フレームを Supabase Realtime の Broadcast で流す。
// 話していないときもダミーが流れるので、外からは、いつ話したかも文の長さも分からない。
// 相手がいるかどうかも、Presence(Supabase に見える)ではなく、開けたフレームの有無で判断する。

import { createClient } from "@supabase/supabase-js";
import { FRAME_INTERVAL_MS, MAX_LEN, type AgentId } from "./config";
import { Courier, type CourierEvent } from "./secure/courier";
import { deriveRoom } from "./secure/room";
import { FRAME_SIZE, Station, frameDigits } from "./secure/station";

export interface LinkStatus {
  /** 自分が回線につながっている */
  connected: boolean;
  /** 鍵交換が済み、相手の声が聞こえている */
  peer: boolean;
  /** 相手が入力中 */
  typing: boolean;
  /** 同じ工作員で別の画面が開かれたので、こちらは止まった */
  retired: boolean;
  /** 読み合わせ用の数字。鍵交換が済むまでは null */
  code: string | null;
  /** いま流れた・聞こえた暗号文の一部 */
  tx: string | null;
  rx: string | null;
}

export const OFFLINE: LinkStatus = {
  connected: false,
  peer: false,
  typing: false,
  retired: false,
  code: null,
  tx: null,
  rx: null,
};

export interface Link {
  /** 送信する文を預ける。届くまで送り直す。戻り値は文の ID */
  send: (text: string, time: string) => string;
  reset: () => void;
  setTyping: (typing: boolean) => void;
  markRead: (id: string) => void;
  close: () => void;
}

interface Options {
  room: string;
  me: AgentId;
  onStatus: (s: LinkStatus) => void;
  onEvent: (e: CourierEvent) => void;
  onError: (message: string) => void;
}

const EVENT = "f";
/** これだけ相手のフレームが開けなければ、いないとみなす */
const PEER_LOST_MS = FRAME_INTERVAL_MS * 5;
const BASE64_SIZE = Math.ceil(FRAME_SIZE / 3) * 4;

export function openLink({ room, me, onStatus, onEvent, onError }: Options): Link {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("SUPABASE KEYS NOT SET (.env.local)");

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const courier = new Courier(MAX_LEN);
  let status = OFFLINE;
  let closed = false;
  let stopTimer = () => {};

  const start = async () => {
    const keys = await deriveRoom(room);
    if (closed) return;
    const station = new Station(keys, me, Date.now());
    const channel = client.channel(keys.channel, { config: { broadcast: { self: false } } });
    let heardAt = -Infinity;

    const report = (next: Partial<LinkStatus> = {}) => {
      const peer = status.connected && station.secure && performance.now() - heardAt < PEER_LOST_MS;
      status = { ...status, ...next };
      status = { ...status, retired: station.retired, peer, typing: peer && courier.peerTyping, code: station.code };
      onStatus(status);
    };

    channel
      .on("broadcast", { event: EVENT }, ({ payload }) => {
        const frame = closed ? null : decode(payload?.d);
        if (!frame) return;
        const body = station.open(frame, Date.now());
        if (!body) return;
        heardAt = performance.now();
        for (const e of courier.unpack(body)) onEvent(e);
        report({ rx: frameDigits(frame) });
      })
      .subscribe((s) => {
        if (!closed) report({ connected: s === "SUBSCRIBED" }); // 再接続のたびにも呼ばれる
      });

    stopTimer = every(FRAME_INTERVAL_MS, () => {
      if (closed) return;
      if (!status.connected || station.retired) return report({ tx: null });
      const frame = station.seal(courier.pack());
      void channel.send({ type: "broadcast", event: EVENT, payload: { d: encode(frame) } });
      report({ tx: frameDigits(frame) });
    });
  };
  start().catch((e) => onError(e instanceof Error ? e.message : String(e)));

  return {
    send: (text, time) => courier.send(text, time),
    reset: () => courier.reset(),
    setTyping: (typing) => {
      courier.typing = typing;
    },
    markRead: (id) => courier.markRead(id),
    close: () => {
      closed = true;
      stopTimer();
      void client.removeAllChannels();
    },
  };
}

/** 一定間隔で呼ぶ。画面が裏に回るとブラウザは通常のタイマーを間引くので、Worker の中で刻む */
function every(ms: number, fn: () => void): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: "text/javascript" }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = fn;
    return () => worker.terminate();
  } catch {
    const id = window.setInterval(fn, ms);
    return () => window.clearInterval(id);
  }
}

const encode = (frame: Uint8Array) => btoa(String.fromCharCode(...frame));

function decode(v: unknown): Uint8Array | null {
  if (typeof v !== "string" || v.length !== BASE64_SIZE) return null;
  try {
    return Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
