"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWindowEvent } from "@/lib/hooks";
import { charFromKey } from "@/lib/keymap";
import { transmit, type Piano } from "@/lib/radio";
import { importPianoKey } from "@/lib/secure/keys";
import { RESET } from "@/lib/secure/keystroke";
import { PIANO_KEY, PIANO_STARTED, load, save } from "@/lib/store";
import { useSong } from "@/lib/useSong";
import SongPicker from "./SongPicker";

const LINK_PREFIX = "#k=";

/** 隠した PC で開いておく画面。演者には見せないので、準備に要る情報だけを出す */
export default function PianoSide() {
  const { keyText, badKey } = usePianoKey();
  const { connected, error, press } = useTransmitter(keyText);
  const song = useSong({ pickerEnabled: true });
  const [played, setPlayed] = useState(false);
  const [focused, setFocused] = useState(true);
  const [ime, setIme] = useState(false);
  useWakeLock();

  useEffect(() => setFocused(document.hasFocus()), []);
  useWindowEvent("focus", () => setFocused(true));
  useWindowEvent("blur", () => setFocused(false));

  useWindowEvent("keydown", (e) => {
    if (e.isComposing || e.key === "Process") {
      setIme(true);
      return;
    }
    if (e.key === "F8") {
      e.preventDefault();
      song.reset();
      press(RESET);
      return;
    }
    const ch = charFromKey(e.key);
    if (ch === null || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (e.repeat) return;
    setIme(false);
    setPlayed(true);
    press(ch);
    song.press(e);
  });

  let air = "OFF";
  if (keyText) air = connected ? "ON" : "CONNECTING";
  let sound = played ? "OK" : "READY. PLAY ANY KEY";
  if (song.loading) sound = "LOADING";
  if (song.error) sound = "OFF";

  return (
    <div className="piano-side">
      <div>PIANO STATION</div>
      <div>KEY   {keyText ? "OK" : "NONE. PRESS F3 ON THE RECEIVER, THEN PASTE HERE (CTRL+V)"}</div>
      <div>AIR   {air}</div>
      <div>SOUND {sound}</div>
      <div>SONG  DROP A .MID FILE, OR TAB = LIST</div>
      {!focused && <div className="alert">CLICK THIS WINDOW. THE PIANO IS NOT HEARD</div>}
      {ime && <div className="alert">IME ON. SWITCH TO DIRECT INPUT</div>}
      {badKey && <div className="alert">BAD KEY. COPY IT AGAIN ON THE RECEIVER (F3)</div>}
      {error && <div className="alert">{error}</div>}
      <SongPicker {...song.picker} />
    </div>
  );
}

/** 受信側からもらった鍵。リンク、貼り付け、前回の保存のどれからでも受け取る */
function usePianoKey() {
  const [keyText, setKeyText] = useState<string | null>(null);
  const [badKey, setBadKey] = useState(false);

  const accept = useCallback((text: string) => {
    const key = text.trim().split(LINK_PREFIX).pop()!;
    const valid = importPianoKey(key) !== null;
    setBadKey(!valid);
    if (!valid) return;
    save(PIANO_KEY, key);
    setKeyText(key);
  }, []);

  const readAddress = useCallback(() => {
    const { hash, pathname } = window.location;
    if (!hash.startsWith(LINK_PREFIX)) return false;
    history.replaceState(null, "", pathname); // 鍵をアドレス欄に残さない
    accept(hash);
    return true;
  }, [accept]);

  useEffect(() => {
    if (readAddress()) return;
    const saved = load(PIANO_KEY);
    if (saved) accept(saved);
  }, [accept, readAddress]);
  useWindowEvent("hashchange", readAddress);
  useWindowEvent("paste", (e) => accept(e.clipboardData?.getData("text") ?? ""));

  return { keyText, badKey };
}

function useTransmitter(keyText: string | null) {
  const piano = useRef<Piano | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const key = keyText && importPianoKey(keyText);
    if (!key) return;
    try {
      const opened = transmit({
        key,
        lastStart: Number(load(PIANO_STARTED)) || 0,
        onStarted: (t) => save(PIANO_STARTED, String(t)),
        onConnected: setConnected,
      });
      piano.current = opened;
      return () => {
        piano.current = null;
        opened.close();
        setConnected(false);
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [keyText]);

  return { connected, error, press: (ch: string) => piano.current?.press(ch) };
}

/** 隠した PC の画面が消えて、放送が止まらないようにする */
function useWakeLock() {
  useEffect(() => {
    const request = () => {
      if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => document.removeEventListener("visibilitychange", request);
  }, []);
}
