// 一方通行の乱数放送を、Supabase Realtime の Broadcast で流す・聴く。
// ピアノ側は弾いていないときも同じ大きさのフレームを流し続け、受信側は聴くだけで何も送らない。

import { createClient } from "@supabase/supabase-js";
import { BROADCAST_INTERVAL_MS } from "./config";
import { decode, encode, every } from "./frameIo";
import { Receiver, Transmitter, type Mark } from "./secure/broadcast";
import { KeyLog, KeyReader, type Heard } from "./secure/keystroke";
import { channelKeys, type PianoKey, type ReceiverKey } from "./secure/keys";
import { frameDigits } from "./secure/station";

const EVENT = "n";
/** これだけフレームが開けなければ、放送は止まっているとみなす */
const LOST_MS = BROADCAST_INTERVAL_MS * 8;

function join(key: PianoKey, onFrame: ((frame: Uint8Array) => void) | null, onConnected: (c: boolean) => void) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apiKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !apiKey) throw new Error("SUPABASE KEYS NOT SET (.env.local)");
  const client = createClient(url, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const channel = client.channel(channelKeys(key).channel, { config: { broadcast: { self: false } } });
  let closed = false;
  channel.on("broadcast", { event: EVENT }, ({ payload }) => {
    const frame = closed ? null : decode(payload?.d);
    if (frame) onFrame?.(frame);
  });
  channel.subscribe((s) => {
    if (!closed) onConnected(s === "SUBSCRIBED"); // 再接続のたびにも呼ばれる
  });
  return {
    send: (frame: Uint8Array) => void channel.send({ type: "broadcast", event: EVENT, payload: { d: encode(frame) } }),
    close: () => {
      closed = true;
      void client.removeAllChannels();
    },
  };
}

export interface Piano {
  press: (ch: string) => void;
  close: () => void;
}

interface TransmitOptions {
  key: PianoKey;
  lastStart: number;
  onStarted: (startedAt: number) => void;
  onConnected: (connected: boolean) => void;
}

export function transmit({ key, lastStart, onStarted, onConnected }: TransmitOptions): Piano {
  const tx = new Transmitter(key, Date.now(), lastStart);
  const log = new KeyLog();
  let started = tx.started;
  let connected = false;
  onStarted(started);
  const radio = join(key, null, (c) => {
    connected = c;
    onConnected(c);
  });
  const stop = every(BROADCAST_INTERVAL_MS, () => {
    if (!connected) return; // 切れているあいだの打鍵は、つながったあとのフレームに載る
    radio.send(tx.seal(log.pack(performance.now()), Date.now()));
    if (tx.started !== started) onStarted((started = tx.started));
  });
  return {
    press: (ch) => log.press(ch, performance.now()),
    close: () => {
      stop();
      radio.close();
    },
  };
}

export interface ReceiveStatus {
  /** 自分が回線につながっている */
  connected: boolean;
  /** 本物のピアノの放送が聞こえている */
  carrier: boolean;
}

interface ReceiveOptions {
  key: ReceiverKey;
  mark: Mark | undefined;
  onMark: (m: Mark) => void;
  onStatus: (s: ReceiveStatus) => void;
  /** 流れてきた暗号文の一部を、数字にしたもの */
  onNumbers: (digits: string) => void;
  onHeard: (h: Heard[]) => void;
}

export function receive({ key, mark, onMark, onStatus, onNumbers, onHeard }: ReceiveOptions): () => void {
  const rx = new Receiver(key, mark);
  const reader = new KeyReader();
  let connected = false;
  let heardAt = -Infinity;
  const report = () => onStatus({ connected, carrier: connected && performance.now() - heardAt < LOST_MS });
  const radio = join(
    key,
    (frame) => {
      const at = performance.now();
      const body = rx.open(frame);
      if (!body) return;
      heardAt = at;
      onMark(rx.heard);
      onNumbers(frameDigits(frame, 13));
      const heard = reader.unpack(body, at);
      if (heard.length) onHeard(heard);
      report();
    },
    (c) => {
      connected = c;
      report();
    },
  );
  const id = window.setInterval(report, 1000);
  return () => {
    window.clearInterval(id);
    radio.close();
  };
}
