// 離れた 2 台をつなぐ通信。1 秒に 1 回、必ず 1 フレームを Supabase Realtime の Broadcast で流す。
// 話していないときもダミーが流れるので、外からは、いつ話したかも文の長さも分からない。
// 相手がいるかどうかも、Presence(Supabase に見える)ではなく、開けたフレームの有無で判断する。

import { createClient } from "@supabase/supabase-js";
import { FRAME_INTERVAL_MS, MAX_LEN, type AgentId } from "./config";
import { Courier, type CourierEvent } from "./secure/courier";
import { deriveRoom } from "./secure/room";
import { decode, encode, every } from "./frameIo";
import { Station, frameDigits } from "./secure/station";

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
  /** 今の照合コードを、自分が確かめた */
  verified: boolean;
  /** 2 人とも確かめたので、文を送れる */
  open: boolean;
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
  verified: false,
  open: false,
  tx: null,
  rx: null,
};

export interface Link {
  /** 送信する文を預ける。届くまで送り直す。戻り値は文の ID */
  send: (text: string, time: string) => string;
  reset: () => void;
  /** 画面に出ていた照合コードが、相手と一致した */
  verify: (code: string) => void;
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
  /** 一致を確かめたコード。相手が替わるとコードも変わるので、そのときは確かめ直しになる */
  let verifiedCode: string | null = null;
  let stopTimer = () => {};

  const start = async () => {
    const keys = await deriveRoom(room);
    if (closed) return;
    const station = new Station(keys, me, Date.now());
    const channel = client.channel(keys.channel, { config: { broadcast: { self: false } } });
    let heardAt = -Infinity;
    const checkCode = () => {
      courier.verified = station.code !== null && station.code === verifiedCode;
    };

    const report = (next: Partial<LinkStatus> = {}) => {
      checkCode();
      const peer = status.connected && station.secure && performance.now() - heardAt < PEER_LOST_MS;
      status = { ...status, ...next };
      status = {
        ...status,
        retired: station.retired,
        peer,
        typing: peer && courier.peerTyping,
        code: station.code,
        verified: courier.verified,
        open: courier.open,
      };
      onStatus(status);
    };

    channel
      .on("broadcast", { event: EVENT }, ({ payload }) => {
        const frame = closed ? null : decode(payload?.d);
        if (!frame) return;
        const body = station.open(frame, Date.now());
        if (!body) return;
        heardAt = performance.now();
        checkCode(); // 相手が替わっていたら、中身を受け取る前に閉じる
        for (const e of courier.unpack(body)) onEvent(e);
        report({ rx: frameDigits(frame) });
      })
      .subscribe((s) => {
        if (!closed) report({ connected: s === "SUBSCRIBED" }); // 再接続のたびにも呼ばれる
      });

    stopTimer = every(FRAME_INTERVAL_MS, () => {
      if (closed) return;
      if (!status.connected || station.retired) return report({ tx: null });
      checkCode();
      const frame = station.seal(courier.pack());
      void channel.send({ type: "broadcast", event: EVENT, payload: { d: encode(frame) } });
      report({ tx: frameDigits(frame) });
    });
  };
  start().catch((e) => onError(e instanceof Error ? e.message : String(e)));

  return {
    send: (text, time) => courier.send(text, time),
    reset: () => courier.reset(),
    verify: (code) => {
      verifiedCode = code;
    },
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
