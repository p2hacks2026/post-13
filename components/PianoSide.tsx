"use client";

import { useEffect, useRef, useState } from "react";
import { SONG_MODE, SONG_URL } from "@/lib/config";
import type { PianoEngine } from "@/lib/engine";
import { charFromKey } from "@/lib/keymap";
import { transmit, type Piano } from "@/lib/radio";
import { SamplePiano } from "@/lib/samplePiano";
import { importPianoKey } from "@/lib/secure/keys";
import { RESET } from "@/lib/secure/keystroke";
import { SongPlayer } from "@/lib/song";
import { PIANO_KEY, PIANO_STARTED, load, save } from "@/lib/store";
import { PianoSynth } from "@/lib/synth";
import { useSongLibrary } from "@/lib/useSongLibrary";
import SongPicker from "./SongPicker";

/** リンク全体でも、鍵だけでも受け付ける */
const keyIn = (s: string) => s.trim().split("#k=").pop()!;

/**
 * ピアノ側。隠した PC で開いておき、弾いた鍵を放送し、曲を鳴らす。
 * 演者に見せる画面ではないので、準備のための小さな字だけを出す。
 */
export default function PianoSide() {
  const [keyText, setKeyText] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [sound, setSound] = useState<"loading" | "ready" | "playing" | "off">("loading");
  const [alert, setAlert] = useState<string | null>(null);
  const [focused, setFocused] = useState(true);
  const [ime, setIme] = useState(false);
  const pianoRef = useRef<Piano | null>(null);
  const songRef = useRef<SongPlayer | null>(null);

  // 曲の差し替え(MIDI のドラッグ＆ドロップと、Tab で開く一覧)
  const songs = useSongLibrary({
    enabled: sound !== "loading",
    apply: (steps) => songRef.current?.setSteps(steps),
    onOpen: () => songRef.current?.releaseAll(),
  });
  const loadLastSong = songs.loadLast;

  // 鍵を受け取る。最初はリンクの # より後ろから、2 回目からは保存したものを使う
  useEffect(() => {
    const accept = (s: string) => {
      if (!importPianoKey(s)) {
        setAlert("BAD KEY. COPY IT AGAIN ON THE RECEIVER (F3)");
        return;
      }
      save(PIANO_KEY, s);
      setAlert(null);
      setKeyText(s);
    };
    const fromLink = () => {
      if (!window.location.hash.startsWith("#k=")) return false;
      const s = keyIn(window.location.hash);
      history.replaceState(null, "", window.location.pathname); // 鍵をアドレス欄に残さない
      accept(s);
      return true;
    };
    if (!fromLink()) {
      const saved = load(PIANO_KEY);
      if (saved) accept(saved);
    }
    const onPaste = (e: ClipboardEvent) => accept(keyIn(e.clipboardData?.getData("text") ?? ""));
    window.addEventListener("hashchange", fromLink);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("hashchange", fromLink);
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  // 放送
  useEffect(() => {
    const key = keyText && importPianoKey(keyText);
    if (!key) return;
    try {
      const piano = transmit({
        key,
        lastStart: Number(load(PIANO_STARTED)) || 0,
        onStarted: (t) => save(PIANO_STARTED, String(t)),
        onConnected: setConnected,
      });
      pianoRef.current = piano;
      return () => {
        pianoRef.current = null;
        piano.close();
        setConnected(false);
      };
    } catch (e) {
      setAlert(e instanceof Error ? e.message : String(e));
    }
  }, [keyText]);

  // 音と鍵盤。音の読み込みは先に済ませ、最初の 1 音から鳴らす
  useEffect(() => {
    let closed = false;
    let engine: PianoEngine | null = null;
    void (async () => {
      try {
        const e = await SamplePiano.create().catch(() => new PianoSynth());
        const last = await loadLastSong();
        const s = last ? new SongPlayer(e, last) : await SongPlayer.load(e, SONG_URL, { mode: SONG_MODE });
        if (closed) return;
        engine = e;
        songRef.current = s;
        setSound("ready");
      } catch (e) {
        console.warn("[PianoSide] 曲を読み込めません:", e);
        if (!closed) setSound("off");
      }
    })();

    const onDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Process") return setIme(true);
      if (e.key === "F8") {
        // テイクのやり直し。受信側の画面も消す
        e.preventDefault();
        songRef.current?.reset();
        pianoRef.current?.press(RESET);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const ch = charFromKey(e.key);
      if (ch === null) return;
      e.preventDefault();
      if (e.repeat) return;
      setIme(false);
      pianoRef.current?.press(ch);
      const song = songRef.current;
      if (engine && song) {
        void engine.resume(); // ブラウザは操作があるまで音を出せない
        song.press(e.code || e.key);
        setSound("playing");
      }
    };
    const onUp = (e: KeyboardEvent) => songRef.current?.release(e.code || e.key);
    const onFocus = () => {
      setFocused(document.hasFocus());
      if (!document.hasFocus()) songRef.current?.releaseAll();
    };
    onFocus();
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onFocus);
    return () => {
      closed = true;
      songRef.current?.releaseAll();
      songRef.current = null;
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onFocus);
    };
  }, [loadLastSong]);

  // 隠した PC の画面が消えて、放送が止まらないようにする
  useEffect(() => {
    const stay = () => {
      if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").catch(() => {});
    };
    stay();
    document.addEventListener("visibilitychange", stay);
    return () => document.removeEventListener("visibilitychange", stay);
  }, []);

  return (
    <div className="piano-side">
      <div>PIANO STATION</div>
      <div>KEY   {keyText ? "OK" : "NONE. PRESS F3 ON THE RECEIVER, THEN PASTE HERE (CTRL+V)"}</div>
      <div>AIR   {!keyText ? "OFF" : connected ? "ON" : "CONNECTING"}</div>
      <div>SOUND {{ loading: "LOADING", ready: "READY. PLAY ANY KEY", playing: "OK", off: "OFF" }[sound]}</div>
      {!focused && <div className="alert">CLICK THIS WINDOW. THE PIANO IS NOT HEARD</div>}
      {ime && <div className="alert">IME ON. SWITCH TO DIRECT INPUT</div>}
      {alert && <div className="alert">{alert}</div>}
      <div>SONG  DROP A .MID FILE, OR TAB = LIST</div>
      <SongPicker {...songs} />
    </div>
  );
}
