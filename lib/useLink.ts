import { useEffect, useRef, useState } from "react";
import type { AgentId } from "./config";
import { OFFLINE, openLink, type Link, type LinkStatus } from "./link";
import type { CourierEvent } from "./secure/courier";

/** 照合の進み具合 */
export type Line = "exchanging" | "verify" | "waiting" | "open" | "cut";

function lineOf(status: LinkStatus, cut: boolean): Line {
  if (cut) return "cut";
  if (!status.code) return "exchanging";
  if (!status.verified) return "verify";
  return status.open ? "open" : "waiting";
}

interface Options {
  remote: { room: string; me: AgentId } | null;
  typing: boolean;
  /** 画面に出ている、相手の最後の文 */
  lastRead: string | undefined;
  onEvent: (event: CourierEvent) => void;
}

export function useLink({ remote, typing, lastRead, onEvent }: Options) {
  const link = useRef<Link | null>(null);
  const [status, setStatus] = useState(OFFLINE);
  const [cut, setCut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestOnEvent = useRef(onEvent);
  latestOnEvent.current = onEvent;

  const room = remote?.room;
  const me = remote?.me;
  useEffect(() => {
    if (!room || !me) return;
    try {
      const opened = openLink({
        room,
        me,
        onStatus: setStatus,
        onError: setError,
        onEvent: (e) => latestOnEvent.current(e),
      });
      link.current = opened;
      return () => {
        link.current = null;
        opened.close();
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [room, me]);

  useEffect(() => link.current?.setTyping(typing), [typing]);

  useEffect(() => {
    if (!lastRead) return;
    const markRead = () => {
      if (document.visibilityState === "visible") link.current?.markRead(lastRead);
    };
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => document.removeEventListener("visibilitychange", markRead);
  }, [lastRead]);

  return {
    status,
    line: lineOf(status, cut),
    error,
    send: (text: string, time: string) => link.current?.send(text, time),
    reset: () => link.current?.reset(),
    verify: () => {
      if (!status.code) return;
      link.current?.verify(status.code);
      setStatus({ ...status, verified: true });
    },
    hangUp: () => {
      link.current?.close();
      link.current = null;
      setStatus(OFFLINE);
      setCut(true);
    },
  };
}
