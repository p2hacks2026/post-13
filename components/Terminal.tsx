"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  AGENTS,
  DECRYPT_BASE_MS,
  DECRYPT_PER_CHAR_MS,
  DECRYPT_TICK_MS,
  KEY_LIGHT_MS,
  MAX_LEN,
  SONG_MODE,
  SONG_URL,
  type AgentId,
} from "@/lib/config";
import { hhmm } from "@/lib/cipher";
import { ENTER, charFromKey, midiForChar } from "@/lib/keymap";
import { OFFLINE, openLink, type Link } from "@/lib/link";
import { SongPlayer } from "@/lib/song";
import type { PianoEngine } from "@/lib/engine";
import { SamplePiano } from "@/lib/samplePiano";
import { PianoSynth } from "@/lib/synth";
import { decryptingMessage, initialState, other, reducer, toSnapshot } from "@/lib/terminalState";
import AgentCard, { type AgentCardProps } from "./AgentCard";
import BootScreen from "./BootScreen";
import ComposeLine from "./ComposeLine";
import Footer from "./Footer";
import Header from "./Header";
import MessageLog from "./MessageLog";
import PianoBar from "./PianoBar";
import Stage from "./Stage";

const BOOT_LINE_MS = 380;

interface Props {
  /** 通信する部屋と、この画面の工作員。null なら 1 台だけで動く */
  remote: { room: string; me: AgentId } | null;
  /** URL の指定の間違いなど、始められない理由 */
  configError?: string;
}

export default function Terminal({ remote, configError }: Props) {
  const room = remote?.room ?? null;
  const me = remote?.me ?? null;
  const [state, dispatch] = useReducer(reducer, me, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const synthRef = useRef<Promise<PianoEngine> | null>(null);
  const songRef = useRef<SongPlayer | null>(null);
  const [tone, setTone] = useState({ pos: 0, len: 0 });
  const [songError, setSongError] = useState<string | null>(null);
  const [lit, setLit] = useState<number | null>(null);
  const litTimer = useRef<number | undefined>(undefined);
  const [imeWarn, setImeWarn] = useState(false);

  const linkRef = useRef<Link | null>(null);
  const [link, setLink] = useState(OFFLINE);
  const [linkError, setLinkError] = useState<string | null>(configError ?? null);
  /** 送信できるか。回線が切れているあいだは、入力中の文を残したまま待つ */
  const canSendRef = useRef(true);
  canSendRef.current = me === null || link.connected;
  const blockedRef = useRef(false);
  blockedRef.current = linkError !== null;

  const resetSong = useCallback(() => {
    const song = songRef.current;
    if (!song) return;
    song.reset();
    setTone({ pos: 0, len: song.length });
  }, []);

  // 相手の端末との通信
  useEffect(() => {
    if (room === null || me === null) return;
    try {
      const l = openLink({
        room,
        me,
        current: () => toSnapshot(stateRef.current),
        onSnapshot: (snapshot) => {
          if (snapshot.reset) resetSong();
          dispatch({ type: "receive", snapshot });
        },
        onStatus: setLink,
      });
      linkRef.current = l;
      return () => {
        linkRef.current = null;
        l.close();
      };
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : String(e));
    }
  }, [room, me, resetSong]);

  // 自分の操作で版が進んだら、相手に送る
  useEffect(() => {
    if (state.rev > 0 && state.author === me) linkRef.current?.send(toSnapshot(stateRef.current));
  }, [state.rev, state.author, me]);

  // 音の準備。ブラウザは操作があるまで音を出せないので、最初のキー入力の中で呼ぶ
  const ensureAudio = useCallback(async () => {
    // 連打で二重に作らないよう、Promise ごと保持する。
    // グランドピアノの録音を鳴らす。読み込めなければ内蔵シンセにする
    synthRef.current ??= (async (): Promise<PianoEngine> => {
      try {
        return await SamplePiano.create();
      } catch (e) {
        console.warn("[ensureAudio] ピアノの録音を使えません。内蔵シンセを使います:", e);
        return new PianoSynth();
      }
    })();
    const synth = await synthRef.current;
    await synth.resume();
    if (!songRef.current) {
      try {
        const song = await SongPlayer.load(synth, SONG_URL, { mode: SONG_MODE });
        songRef.current = song;
        setTone({ pos: song.position, len: song.length });
      } catch (e) {
        setSongError(e instanceof Error ? e.message : String(e));
      }
    }
  }, []);

  // キー入力
  useEffect(() => {
    const send = () => {
      if (canSendRef.current) dispatch({ type: "send", time: hhmm() });
    };
    const onDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Process") {
        setImeWarn(true); // 日本語入力がオンになっている
        return;
      }

      // 監督用のキー(PC のキーボードで押す。曲は進まない)
      switch (e.key) {
        case "F7": // 手番を入れ替える
          e.preventDefault();
          dispatch({ type: "switchTurn" });
          return;
        case "F8": // テイクのやり直し(起動画面に戻る)
          e.preventDefault();
          resetSong();
          dispatch({ type: "reset" });
          return;
        case "F9": // 入力中の文を消す
          e.preventDefault();
          dispatch({ type: "clearDraft" });
          return;
        case "F10": // 送信(Enter と同じ)
          e.preventDefault();
          send();
          return;
        case "F1":
        case "F5":
          e.preventDefault();
          return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const s = stateRef.current;
      if (s.phase === "boot") {
        e.preventDefault();
        if (blockedRef.current) return;
        void ensureAudio();
        dispatch({ type: "bootStart" });
        return;
      }
      if (s.phase !== "main") return;

      const ch = charFromKey(e.key);
      if (ch === null) return;
      e.preventDefault();
      if (e.repeat) return;
      setImeWarn(false);

      // どの鍵でも(Space・Enter・Backspace も)曲を 1 音進める
      const song = songRef.current;
      if (song) {
        song.press(e.code || e.key);
        setTone({ pos: song.position, len: song.length });
      }

      // 押した鍵を光らせる
      const midi = midiForChar(ch);
      if (midi !== undefined) {
        setLit(midi);
        window.clearTimeout(litTimer.current);
        litTimer.current = window.setTimeout(() => setLit(null), KEY_LIGHT_MS);
      }

      if (ch === ENTER) send();
      else dispatch({ type: "type", ch });
    };
    const onUp = (e: KeyboardEvent) => songRef.current?.release(e.code || e.key);
    const onBlur = () => songRef.current?.releaseAll();

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [ensureAudio, resetSong]);

  // 起動の演出: 1 行ずつ表示して、終わったらメイン画面へ
  const bootLines = [
    "INITIALIZING CIPHER MODULE ...... OK",
    `LOADING TONE SEQUENCE ........... ${tone.len ? `${tone.len} STEPS` : "----"}`,
    `HANDSHAKE CH#07 7.215MHz ........ ${me === null || link.connected ? "OK" : "NO CARRIER"}`,
    me === null || link.peer ? "LINK ESTABLISHED" : "AWAITING REMOTE STATION",
  ];
  useEffect(() => {
    if (state.phase !== "booting") return;
    const done = state.bootLine >= bootLines.length;
    const id = window.setTimeout(
      () => dispatch({ type: done ? "bootDone" : "bootLine" }),
      done ? 700 : BOOT_LINE_MS,
    );
    return () => window.clearTimeout(id);
  }, [state.phase, state.bootLine, bootLines.length]);

  // 解読のアニメーション
  const dec = decryptingMessage(state);
  useEffect(() => {
    if (!dec || state.phase !== "main") return; // 起動画面のあいだに届いた分は、開いてから解読する
    const amount = DECRYPT_TICK_MS / (DECRYPT_BASE_MS + DECRYPT_PER_CHAR_MS * dec.text.length);
    const id = window.setInterval(() => dispatch({ type: "tick", amount }), DECRYPT_TICK_MS);
    return () => window.clearInterval(id);
  }, [dec?.id, dec?.text.length, state.phase]);

  if (state.phase !== "main") {
    return (
      <Stage>
        <BootScreen
          started={state.phase === "booting"}
          lines={bootLines.slice(0, state.bootLine)}
          error={linkError ?? songError}
        />
      </Stage>
    );
  }

  const card = (id: AgentId): AgentCardProps => {
    const base = { label: AGENTS[id].label, code: AGENTS[id].code };
    if (dec) {
      const receiving = id !== dec.from;
      return {
        ...base,
        active: receiving,
        status: receiving ? "▼ RECEIVING" : "▲ SENT",
        foot: receiving ? "NEXT TURN" : "STANDBY",
      };
    }
    const mine = id === state.turn;
    if (me !== null && id !== me && !link.peer) {
      return { ...base, active: mine, status: "× NO SIGNAL", foot: mine ? "AWAITING PEER" : "STANDBY" };
    }
    return {
      ...base,
      active: mine,
      status: mine ? "▶ ON AIR" : "■ LISTENING",
      foot: !mine ? "STANDBY" : me === null || id === me ? "YOUR TURN" : "PEER TURN",
    };
  };

  const promptAgent = me ?? (dec ? other(dec.from) : state.turn);
  const listening = me !== null && state.turn !== me;
  const hint = dec
    ? "INPUT LOCKED UNTIL DECRYPTED"
    : listening
      ? "AWAITING TRANSMISSION"
      : `${state.draft.length}/${MAX_LEN}   ${me !== null && !link.connected ? "LINK DOWN - HOLD" : "ENTER = SEND"}`;
  const linkText =
    me === null
      ? null
      : !link.connected
        ? "LINK DOWN"
        : link.duplicate
          ? `AGENT ${me} IN USE ELSEWHERE`
          : link.peer
            ? "LINK OK"
            : "PEER OFFLINE";

  return (
    <Stage>
      <div className="term">
        <Header imeWarn={imeWarn} />
        <div className="term-middle">
          <AgentCard {...card("A")} />
          <MessageLog messages={state.messages} />
          <AgentCard {...card("B")} />
        </div>
        <ComposeLine
          prompt={AGENTS[promptAgent].code}
          draft={state.draft}
          locked={!!dec || listening}
          hint={hint}
        />
        <PianoBar lit={lit} />
        <Footer tonePos={tone.pos} toneLen={tone.len} error={songError} link={linkText} />
      </div>
    </Stage>
  );
}
