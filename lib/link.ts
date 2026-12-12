import { connect, joinChannel, type Channel } from "./channel";
import { FRAME_INTERVAL_MS, MAX_LEN, type AgentId } from "./config";
import { every } from "./every";
import { Courier, type CourierEvent } from "./secure/courier";
import { frameDigits } from "./secure/frame";
import { deriveRoom } from "./secure/room";
import { Station } from "./secure/station";

const EVENT = "f";
const PEER_LOST_MS = FRAME_INTERVAL_MS * 5;

export const OFFLINE = {
  connected: false,
  /** 鍵交換が済み、相手が聞こえている */
  peer: false,
  typing: false,
  /** 同じ工作員で別の画面が開かれ、こちらは止まった */
  retired: false,
  /** 読み合わせる数字 */
  code: null as string | null,
  verified: false,
  /** 2 人とも照合した */
  open: false,
  tx: null as string | null,
  rx: null as string | null,
};
export type LinkStatus = typeof OFFLINE;

export interface Link {
  send: (text: string, time: string) => string;
  reset: () => void;
  verify: (code: string) => void;
  setTyping: (typing: boolean) => void;
  markRead: (id: string) => void;
  close: () => void;
}

interface Options {
  room: string;
  me: AgentId;
  onStatus: (status: LinkStatus) => void;
  onEvent: (event: CourierEvent) => void;
  onError: (message: string) => void;
}

export function openLink({ room, me, onStatus, onEvent, onError }: Options): Link {
  const client = connect();
  const courier = new Courier(MAX_LEN);
  let status = OFFLINE;
  let verifiedCode: string | null = null;
  let closed = false;
  let channel: Channel | undefined;
  let stop: (() => void) | undefined;

  const start = async () => {
    const keys = await deriveRoom(room);
    if (closed) return;
    const station = new Station(keys, me, Date.now());
    let heardAt = -Infinity;

    // 相手が替わるとコードも変わる。そのときは照合からやり直す
    const checkCode = () => {
      courier.verified = station.code !== null && station.code === verifiedCode;
    };
    const report = (change: Partial<LinkStatus>) => {
      checkCode();
      const connected = change.connected ?? status.connected;
      const peer = connected && station.secure && performance.now() - heardAt < PEER_LOST_MS;
      status = {
        ...status,
        ...change,
        peer,
        typing: peer && courier.peerTyping,
        retired: station.retired,
        code: station.code,
        verified: courier.verified,
        open: courier.open,
      };
      onStatus(status);
    };

    const joined = joinChannel(client, {
      name: keys.channel,
      event: EVENT,
      onFrame: (frame) => {
        const payload = station.open(frame, Date.now());
        if (!payload) return;
        heardAt = performance.now();
        checkCode();
        courier.unpack(payload).forEach(onEvent);
        report({ rx: frameDigits(frame) });
      },
      onConnected: (connected) => report({ connected }),
    });
    channel = joined;
    stop = every(FRAME_INTERVAL_MS, () => {
      if (!status.connected || station.retired) {
        report({ tx: null });
        return;
      }
      checkCode();
      const frame = station.seal(courier.pack());
      joined.send(frame);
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
      stop?.();
      channel?.close();
    },
  };
}
