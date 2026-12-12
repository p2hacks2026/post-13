"use client";

import { useCallback, useEffect, useState } from "react";
import { DECRYPT_TICK_MS, QUIET_MS, REVEAL_MS } from "@/lib/config";
import { useFlash, useWindowEvent } from "@/lib/hooks";
import { GAP, type Letter, type Telegram } from "@/lib/receiverState";
import { exportPianoKey, exportReceiverKey, importReceiverKey, newReceiverKey, type ReceiverKey } from "@/lib/secure/keys";
import { RECEIVER_KEY, RECEIVER_MARK, load, save } from "@/lib/store";
import { useReceiver } from "@/lib/useReceiver";
import Header from "./Header";
import PianoBar from "./PianoBar";
import Stage from "./Stage";

const LOST = "[LOST]";
const NOTICE_MS = 4000;

export default function ReceiverScreen() {
  const [key, renewKey] = useReceiverKey();
  const { status, everHeard, rows, error, message, lit, clear } = useReceiver(key);
  const now = useClockSince(message.lastAt);
  const [notice, say] = useFlash<string>(NOTICE_MS);
  const [confirming, askAgain] = useFlash<true>(NOTICE_MS);

  const copyKey = async (k: ReceiverKey) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/piano#k=${exportPianoKey(k)}`);
      say("KEY COPIED. OPEN IT ON THE PIANO PC");
    } catch {
      say("COPY FAILED. CLICK THIS WINDOW AND PRESS F3 AGAIN");
    }
  };

  useWindowEvent("keydown", (e) => {
    if (!["F2", "F3", "F8"].includes(e.key)) return;
    e.preventDefault();
    if (e.repeat || !key) return;
    if (e.key === "F8") {
      clear();
    } else if (e.key === "F3") {
      void copyKey(key);
    } else if (confirming) {
      renewKey();
      say("NEW KEY MADE. F3 = COPY KEY FOR PIANO");
    } else {
      askAgain(true);
      say("PRESS F2 AGAIN TO DISCARD THE CURRENT KEY");
    }
  });

  const active = now - message.lastAt < QUIET_MS;
  const receiving = active && !message.done;
  let signal = receiving ? "RECEIVING" : "CARRIER";
  if (!status.carrier) signal = "NO CARRIER";
  if (!status.connected) signal = "LINK DOWN";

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
            {active && <Live letters={message.live} done={message.done} now={now} />}
            {key && !everHeard && (
              <div className="setup">
                <div className="setup-title">{error ? "RECEIVER OFFLINE" : "SEARCHING FOR SIGNAL"}</div>
                <div className="dim">{error ?? "F3 = COPY KEY FOR PIANO"}</div>
              </div>
            )}
          </div>
          <Telegrams telegrams={message.telegrams} />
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

function Live({ letters, done, now }: { letters: Letter[]; done: boolean; now: number }) {
  return (
    <div className="live">
      <div className={`live-text ${letters.length > 60 ? "live-long" : ""}`}>
        {letters.map(({ ch, at }, i) => {
          const hidden = ch !== " " && now - at < REVEAL_MS;
          let shown = hidden ? Math.floor(Math.random() * 10) : ch;
          if (ch === GAP) shown = LOST;
          return (
            <span key={i} className={hidden || ch === GAP ? "live-hidden" : undefined}>
              {shown}
            </span>
          );
        })}
        {!done && <span className="blink">_</span>}
      </div>
    </div>
  );
}

function Telegrams({ telegrams }: { telegrams: Telegram[] }) {
  return (
    <div className="telegrams">
      <span className="dim">── DECRYPTED ──</span>
      <div className="log-scroll">
        {telegrams.toReversed().map((t) => (
          <div key={t.id} className="telegram">
            <div className="telegram-time">{`${String(t.id).padStart(3, "0")}  ${t.time}`}</div>
            {t.text.replaceAll(GAP, LOST)}
          </div>
        ))}
      </div>
    </div>
  );
}

function useReceiverKey() {
  const [key, setKey] = useState<ReceiverKey | null>(null);
  const renew = useCallback(() => {
    const next = newReceiverKey();
    save(RECEIVER_KEY, exportReceiverKey(next));
    save(RECEIVER_MARK, "");
    setKey(next);
  }, []);
  useEffect(() => {
    const saved = importReceiverKey(load(RECEIVER_KEY) ?? "");
    if (saved) setKey(saved);
    else renew();
  }, [renew]);
  return [key, renew] as const;
}

/** 最後の打鍵から QUIET_MS のあいだだけ進む時計 */
function useClockSince(start: number) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (start === -Infinity) return;
    setNow(performance.now());
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t - start > QUIET_MS) window.clearInterval(id);
    }, DECRYPT_TICK_MS);
    return () => window.clearInterval(id);
  }, [start]);
  return now;
}
