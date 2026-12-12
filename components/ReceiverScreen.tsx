"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { DECRYPT_TICK_MS, KEY_LIGHT_MS, PLAYBACK_DELAY_MS, QUIET_MS, REVEAL_MS } from "@/lib/config";
import { hhmm } from "@/lib/cipher";
import { midiForChar } from "@/lib/keymap";
import { Playback } from "@/lib/playback";
import { receive, type ReceiveStatus } from "@/lib/radio";
import { GAP, initialReceiver, receiverReducer, type ReceiverState } from "@/lib/receiverState";
import { exportPianoKey, exportReceiverKey, importReceiverKey, newReceiverKey, type ReceiverKey } from "@/lib/secure/keys";
import { RECEIVER_KEY, RECEIVER_MARK, load, save } from "@/lib/store";
import Header from "./Header";
import PianoBar from "./PianoBar";
import Stage from "./Stage";

/** 画面に残す数字の行数 */
const ROWS = 14;
/** これより前の打鍵は、聴き始める前のもの。演出なしで一度に出す */
const STALE_MS = 5000;

function storedMark() {
  try {
    const m = JSON.parse(load(RECEIVER_MARK) ?? "");
    if (Number.isFinite(m.startedAt) && Number.isFinite(m.n)) return { startedAt: m.startedAt as number, n: m.n as number };
  } catch {
    // まだ何も聴いていない
  }
  return undefined;
}

/** 受信側。聴くだけで、何も送らない */
export default function ReceiverScreen() {
  const [key, setKey] = useState<ReceiverKey | null>(null);
  const [status, setStatus] = useState<ReceiveStatus>({ connected: false, carrier: false });
  const [everHeard, setEverHeard] = useState(false);
  const [rows, setRows] = useState<{ id: number; digits: string }[]>([]);
  const [state, dispatch] = useReducer(receiverReducer, initialReceiver);
  const [lit, setLit] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const renewing = useRef(false);

  const makeKey = useCallback(() => {
    const k = newReceiverKey();
    save(RECEIVER_KEY, exportReceiverKey(k));
    save(RECEIVER_MARK, "");
    setKey(k);
    setEverHeard(false);
    setRows([]);
    dispatch({ type: "clear" });
  }, []);

  useEffect(() => {
    const saved = importReceiverKey(load(RECEIVER_KEY) ?? "");
    if (saved) setKey(saved);
    else makeKey();
  }, [makeKey]);

  // 聴く
  useEffect(() => {
    if (!key) return;
    const playback = new Playback();
    let litTimer = 0;
    let rowId = 0;
    try {
      const stop = receive({
        key,
        mark: storedMark(),
        onMark: (m) => save(RECEIVER_MARK, JSON.stringify(m)),
        onStatus: (s) => {
          setStatus(s);
          if (s.carrier) setEverHeard(true);
        },
        onNumbers: (digits) => setRows((r) => [...r, { id: rowId++, digits }].slice(-ROWS)),
        onHeard: (heard) => {
          const t = performance.now();
          for (const h of heard) {
            if (h.type === "gap") {
              playback.add(t, () => dispatch({ type: "gap", at: performance.now() }));
              continue;
            }
            // 弾いたときと同じ間隔になるように、少し遅らせて 1 つずつ出す
            const stale = t - h.at > STALE_MS;
            const time = hhmm(new Date(Date.now() - (t - h.at)));
            playback.add(h.at + PLAYBACK_DELAY_MS, () => {
              dispatch({ type: "key", ch: h.ch, at: stale ? h.at : performance.now(), time });
              const midi = midiForChar(h.ch);
              if (stale || midi === undefined) return;
              setLit(midi);
              window.clearTimeout(litTimer);
              litTimer = window.setTimeout(() => setLit(null), KEY_LIGHT_MS);
            });
          }
        },
      });
      return () => {
        stop();
        playback.clear();
        window.clearTimeout(litTimer);
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [key]);

  // 大きな表示が出ているあいだだけ、文字の変化と消えるまでの時間を進める
  const active = state.lastAt > -Infinity && now - state.lastAt < QUIET_MS;
  useEffect(() => {
    setNow(performance.now());
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t - state.lastAt > QUIET_MS) window.clearInterval(id);
    }, DECRYPT_TICK_MS);
    return () => window.clearInterval(id);
  }, [state.lastAt]);

  // 準備のための PC のキー
  useEffect(() => {
    const say = (s: string) => {
      setNotice(s);
      window.setTimeout(() => setNotice((n) => (n === s ? null : n)), 4000);
    };
    const onDown = async (e: KeyboardEvent) => {
      if (!["F2", "F3", "F8"].includes(e.key)) return;
      e.preventDefault();
      if (e.repeat || !key) return;
      if (e.key === "F8") return dispatch({ type: "clear" });
      if (e.key === "F3") {
        try {
          await navigator.clipboard.writeText(`${window.location.origin}/piano#k=${exportPianoKey(key)}`);
          say("KEY COPIED. OPEN IT ON THE PIANO PC");
        } catch {
          say("COPY FAILED. CLICK THIS WINDOW AND PRESS F3 AGAIN");
        }
        return;
      }
      // F2: 作り直すと今のピアノの放送は聞こえなくなるので、2 回押したときだけ
      if (renewing.current) {
        renewing.current = false;
        makeKey();
        say("NEW KEY MADE. F3 = COPY KEY FOR PIANO");
      } else {
        renewing.current = true;
        window.setTimeout(() => (renewing.current = false), 4000);
        say("PRESS F2 AGAIN TO DISCARD THE CURRENT KEY");
      }
    };
    window.addEventListener("keydown", onDown);
    return () => window.removeEventListener("keydown", onDown);
  }, [key, makeKey]);

  const receiving = active && !state.done;
  const signal = !status.connected ? "LINK DOWN" : !status.carrier ? "NO CARRIER" : receiving ? "RECEIVING" : "CARRIER";

  return (
    <Stage>
      <div className="receiver">
        <Header imeWarn={false} />
        <div className="receiver-middle">
          <div className="intercept">
            <div className={`numbers ${active ? "numbers-quiet" : ""}`}>
              {rows.map((r) => (
                <div key={r.id}>{r.digits}</div>
              ))}
            </div>
            {active && <Live state={state} now={now} />}
            {key && !everHeard && (
              <div className="setup">
                <div className="setup-title">{error ? "RECEIVER OFFLINE" : "SEARCHING FOR SIGNAL"}</div>
                <div className="dim">{error ?? "F3 = COPY KEY FOR PIANO"}</div>
              </div>
            )}
          </div>
          <div className="telegrams">
            <span className="dim">── DECRYPTED ──</span>
            <div className="log-scroll">
              {/* 新しいものを上に */}
              {[...state.telegrams].reverse().map((t) => (
                <div key={t.id} className="telegram">
                  <div className="telegram-time">
                    {String(t.id).padStart(3, "0")}
                    {"  "}
                    {t.time}
                  </div>
                  {t.text.replaceAll(GAP, "[LOST]")}
                </div>
              ))}
            </div>
          </div>
        </div>
        <PianoBar lit={lit} />
        <div className="footer">
          <span className={receiving ? "" : "dim"}>{signal}</span>
          <span className="dim">{notice ?? "X25519 + ML-KEM-768 / AES-256-GCM"}</span>
        </div>
      </div>
    </Stage>
  );
}

/** いま届いている文。1 文字ずつ、数字から本当の文字に変わる */
function Live({ state, now }: { state: ReceiverState; now: number }) {
  return (
    <div className="live">
      <div className={`live-text ${state.live.length > 60 ? "live-long" : ""}`}>
        {state.live.map((l, i) => {
          if (l.ch === GAP) return <span key={i} className="live-hidden">[LOST]</span>;
          const hidden = l.ch !== " " && now - l.at < REVEAL_MS;
          return (
            <span key={i} className={hidden ? "live-hidden" : undefined}>
              {hidden ? Math.floor(Math.random() * 10) : l.ch}
            </span>
          );
        })}
        {!state.done && <span className="blink">_</span>}
      </div>
    </div>
  );
}
