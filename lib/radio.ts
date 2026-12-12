import { connect, joinChannel } from "./channel";
import { BROADCAST_INTERVAL_MS } from "./config";
import { every } from "./every";
import { Receiver, Transmitter, type Mark } from "./secure/broadcast";
import { frameDigits } from "./secure/frame";
import { channelKeys, type PianoKey, type ReceiverKey } from "./secure/keys";
import { KeyLog, KeyReader, type Heard } from "./secure/keystroke";

const EVENT = "n";
const LOST_MS = BROADCAST_INTERVAL_MS * 8;
const DIGIT_GROUPS = 13;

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

  const channel = joinChannel(connect(), {
    name: channelKeys(key).channel,
    event: EVENT,
    onConnected: (c) => {
      connected = c;
      onConnected(c);
    },
  });
  const stop = every(BROADCAST_INTERVAL_MS, () => {
    if (!connected) return;
    channel.send(tx.seal(log.pack(performance.now()), Date.now()));
    if (tx.started !== started) {
      started = tx.started;
      onStarted(started);
    }
  });

  return {
    press: (ch) => log.press(ch, performance.now()),
    close: () => {
      stop();
      channel.close();
    },
  };
}

export interface ReceiveStatus {
  connected: boolean;
  /** ピアノの放送が聞こえている */
  carrier: boolean;
}

interface ReceiveOptions {
  key: ReceiverKey;
  mark?: Mark;
  onMark: (mark: Mark) => void;
  onStatus: (status: ReceiveStatus) => void;
  onDigits: (digits: string) => void;
  onHeard: (heard: Heard[]) => void;
}

export function receive({ key, mark, onMark, onStatus, onDigits, onHeard }: ReceiveOptions): () => void {
  const rx = new Receiver(key, mark);
  const reader = new KeyReader();
  let connected = false;
  let heardAt = -Infinity;
  const report = () => onStatus({ connected, carrier: connected && performance.now() - heardAt < LOST_MS });

  const channel = joinChannel(connect(), {
    name: channelKeys(key).channel,
    event: EVENT,
    onFrame: (frame) => {
      const now = performance.now();
      const payload = rx.open(frame);
      if (!payload) return;
      heardAt = now;
      onMark(rx.heard);
      onDigits(frameDigits(frame, DIGIT_GROUPS));
      onHeard(reader.unpack(payload, now));
      report();
    },
    onConnected: (c) => {
      connected = c;
      report();
    },
  });
  const timer = setInterval(report, 1000);

  return () => {
    clearInterval(timer);
    channel.close();
  };
}
