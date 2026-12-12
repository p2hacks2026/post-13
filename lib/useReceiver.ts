import { useEffect, useReducer, useState } from "react";
import { hhmm } from "./cipher";
import { PLAYBACK_DELAY_MS } from "./config";
import { useLitKey } from "./hooks";
import { Playback } from "./playback";
import { receive } from "./radio";
import { initialReceiver, receiverReducer } from "./receiverState";
import type { Mark } from "./secure/broadcast";
import type { ReceiverKey } from "./secure/keys";
import type { Heard } from "./secure/keystroke";
import { RECEIVER_MARK, load, save } from "./store";

const MAX_ROWS = 14;
/** これより前の打鍵は、画面を開く前のもの。鍵盤を光らせずに文だけ出す */
const STALE_MS = 5000;

function loadMark(): Mark | undefined {
  try {
    const { startedAt, n } = JSON.parse(load(RECEIVER_MARK) ?? "");
    return Number.isFinite(startedAt) && Number.isFinite(n) ? { startedAt, n } : undefined;
  } catch {
    return undefined;
  }
}

export function useReceiver(key: ReceiverKey | null) {
  const [status, setStatus] = useState({ connected: false, carrier: false });
  const [everHeard, setEverHeard] = useState(false);
  const [rows, setRows] = useState<{ id: number; digits: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, dispatch] = useReducer(receiverReducer, initialReceiver);
  const [lit, light] = useLitKey();

  useEffect(() => {
    if (!key) return;
    const playback = new Playback();
    let rowId = 0;

    const play = (h: Heard) => {
      const now = performance.now();
      if (h.type === "gap") {
        playback.add(now, () => dispatch({ type: "gap", at: performance.now() }));
        return;
      }
      const age = now - h.at;
      const stale = age > STALE_MS;
      const time = hhmm(new Date(Date.now() - age));
      playback.add(h.at + PLAYBACK_DELAY_MS, () => {
        dispatch({ type: "key", ch: h.ch, at: stale ? h.at : performance.now(), time });
        if (!stale) light(h.ch);
      });
    };

    try {
      const stop = receive({
        key,
        mark: loadMark(),
        onMark: (mark) => save(RECEIVER_MARK, JSON.stringify(mark)),
        onStatus: (s) => {
          setStatus(s);
          if (s.carrier) setEverHeard(true);
        },
        onDigits: (digits) => setRows((r) => [...r, { id: rowId++, digits }].slice(-MAX_ROWS)),
        onHeard: (heard) => heard.forEach(play),
      });
      return () => {
        stop();
        playback.clear();
        setRows([]);
        setEverHeard(false);
        dispatch({ type: "clear" });
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [key, light]);

  return { status, everHeard, rows, error, message, lit, clear: () => dispatch({ type: "clear" }) };
}
