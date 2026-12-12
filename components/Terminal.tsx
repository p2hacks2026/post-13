"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  AGENTS,
  DECRYPT_TICK_MS,
  KEY_LIGHT_MS,
  MAX_LEN,
  SONG_MODE,
  SONG_URL,
  type AgentId,
} from "@/lib/config";
import { hhmm } from "@/lib/cipher";
import { BACKSPACE, ENTER, charFromKey, midiForChar } from "@/lib/keymap";
import { OFFLINE, openLink, type Link } from "@/lib/link";
import { newRoom } from "@/lib/secure/room";
import { SongPlayer } from "@/lib/song";
import type { PianoEngine } from "@/lib/engine";
import { SamplePiano } from "@/lib/samplePiano";
import { useSongLibrary } from "@/lib/useSongLibrary";
import { PianoSynth } from "@/lib/synth";
import { canType, decryptingMessage, initialState, other, reducer } from "@/lib/terminalState";
import AgentCard, { type AgentCardProps } from "./AgentCard";
import BootScreen from "./BootScreen";
import ComposeLine from "./ComposeLine";
import Footer from "./Footer";
import Header from "./Header";
import MessageLog from "./MessageLog";
import OnAir from "./OnAir";
import PianoBar from "./PianoBar";
import SongPicker from "./SongPicker";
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
  const blockedRef = useRef(false);
  blockedRef.current = linkError !== null;

  // 照合。2 人とも「一致した」と答えるまで、文は送れない
  const [cut, setCut] = useState(false);
  const line = cut ? "cut" : !link.code ? "exchanging" : !link.verified ? "verify" : !link.open ? "waiting" : "open";
  const lineRef = useRef<typeof line>(line);
  lineRef.current = line;
  const codeRef = useRef(link.code);
  codeRef.current = link.code;
  /** 照合の答え。打ちかけの文と混ざらないよう、別に持つ */
  const [answer, setAnswer] = useState("");
  const answerRef = useRef(answer);
  answerRef.current = answer;
  // 相手が替わってコードが変わったら、打ちかけの答えは捨てる
  useEffect(() => setAnswer(""), [link.code]);

  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(id);
  }, [notice]);

  const resetSong = useCallback(() => {
    const song = songRef.current;
    if (!song) return;
    song.reset();
    setTone({ pos: 0, len: song.length });
  }, []);

  // 曲の差し替え(MIDI のドラッグ＆ドロップと、Tab で開く一覧)
  const songs = useSongLibrary({
    enabled: state.phase === "main",
    apply: (steps) => {
      const song = songRef.current;
      if (!song) return; // 音の準備前。次に選ぶ曲は保存してあり、準備のときに読まれる
      song.setSteps(steps);
      setTone({ pos: 0, len: song.length });
    },
    onOpen: () => songRef.current?.releaseAll(),
  });
  const loadLastSong = songs.loadLast;

  // 相手の端末との通信
  useEffect(() => {
    if (room === null || me === null) return;
    try {
      const l = openLink({
        room,
        me,
        onStatus: setLink,
        onError: setLinkError,
        onEvent: (e) => {
          if (e.type === "letter") dispatch({ type: "receive", ...e.letter });
          else {
            if (e.type === "reset") resetSong();
            dispatch(e);
          }
        },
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

  // 入力中であることを相手に伝える
  const typing = state.draft !== "";
  useEffect(() => linkRef.current?.setTyping(typing), [typing]);

  // 解読が終わって画面に出ている最後の文までを、既読として相手に伝える
  const lastRead = state.phase === "main" ? state.messages.findLast((m) => m.from !== me && m.progress >= 1)?.id : undefined;
  useEffect(() => {
    if (me === null || lastRead === undefined) return;
    const mark = () => {
      if (document.visibilityState === "visible") linkRef.current?.markRead(lastRead);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [me, lastRead]);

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
        // 前回選んだ(落として保存した)曲があればそれを、なければ同梱の曲を使う
        const last = await loadLastSong();
        const song = last
          ? new SongPlayer(synth, last)
          : await SongPlayer.load(synth, SONG_URL, { mode: SONG_MODE });
        songRef.current = song;
        setTone({ pos: song.position, len: song.length });
      } catch (e) {
        setSongError(e instanceof Error ? e.message : String(e));
      }
    }
  }, [loadLastSong]);

  // キー入力
  useEffect(() => {
    const send = () => {
      const s = stateRef.current;
      const text = s.draft.trim();
      if (!canType(s) || !text) return;
      if (me !== null && lineRef.current !== "open") return; // 照合が済むまで、打った文は残して待つ
      const time = hhmm();
      const id = linkRef.current?.send(text, time) ?? `${performance.now()}`;
      dispatch({ type: "send", id, time });
    };
    /** 照合の答えを決める */
    const submitAnswer = () => {
      const a = answerRef.current;
      setAnswer("");
      if (a === "MATCH" && codeRef.current) {
        linkRef.current?.verify(codeRef.current);
        setLink((l) => ({ ...l, verified: true }));
      } else if (a === "CUT") {
        linkRef.current?.close();
        linkRef.current = null;
        setLink(OFFLINE);
        setCut(true);
      }
    };
    const copyInvite = async () => {
      if (room === null || me === null) return;
      const to = other(me);
      const url = new URL(window.location.href);
      url.hash = `room=${room}&agent=${to}`;
      try {
        await navigator.clipboard.writeText(url.href);
        setNotice(`INVITE LINK FOR AGENT ${to} COPIED`);
      } catch {
        setNotice("COPY FAILED. COPY THE ADDRESS BAR");
      }
    };
    const onDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Process") {
        setImeWarn(true); // 日本語入力がオンになっている
        return;
      }

      // 監督用のキー(PC のキーボードで押す。曲は進まない)
      switch (e.key) {
        case "F2": // 新しい部屋を作る。会話の途中では、誤って切れないよう何もしない
          e.preventDefault();
          if (stateRef.current.phase === "boot" || lineRef.current === "cut") {
            window.location.assign(`${window.location.pathname}#room=${newRoom()}&agent=A`);
          }
          return;
        case "F3": // 相手に渡すリンクをコピーする
          e.preventDefault();
          void copyInvite();
          return;
        case "F7": // 手番を入れ替える
          e.preventDefault();
          dispatch({ type: "switchTurn" });
          return;
        case "F8": // テイクのやり直し(起動画面に戻る)
          e.preventDefault();
          resetSong();
          linkRef.current?.reset();
          dispatch({ type: "reset" });
          return;
        case "F9": // 入力中の文を消す
          e.preventDefault();
          dispatch({ type: "clearDraft" });
          return;
        case "F10": // 送信(Enter と同じ)
          e.preventDefault();
          if (lineRef.current === "verify") submitAnswer();
          else send();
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

      if (lineRef.current === "verify") {
        if (ch === ENTER) submitAnswer();
        else setAnswer((a) => (ch === BACKSPACE ? a.slice(0, -1) : (a + ch.toUpperCase()).slice(0, 10)));
      } else if (ch === ENTER) send();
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
  }, [ensureAudio, resetSong, room, me]);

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

  // 解読のアニメーション。起動画面のあいだに届いた分は、開いてから解読する
  const dec = decryptingMessage(state);
  const decrypting = dec !== undefined && state.phase === "main";
  useEffect(() => {
    if (!decrypting) return;
    const id = window.setInterval(() => dispatch({ type: "tick", ms: DECRYPT_TICK_MS }), DECRYPT_TICK_MS);
    return () => window.clearInterval(id);
  }, [decrypting]);

  if (state.phase !== "main") {
    return (
      <Stage>
        <BootScreen
          started={state.phase === "booting"}
          blocked={linkError !== null}
          hint={
            notice ??
            (me === null ? "F2 = NEW SECURE LINE FOR TWO STATIONS" : `F3 = COPY INVITE LINK FOR AGENT ${other(me)}   F2 = NEW LINE`)
          }
          lines={bootLines.slice(0, state.bootLine)}
          error={linkError ?? songError}
        />
        <SongPicker {...songs} />
      </Stage>
    );
  }

  const card = (id: AgentId): AgentCardProps => {
    const base = { label: AGENTS[id].label, code: AGENTS[id].code };
    if (me !== null) {
      // 通信するとき。打っている側を光らせる
      const mine = id === me;
      const keying = mine ? typing : link.typing;
      const online = mine ? link.connected && !link.retired : link.peer;
      return {
        ...base,
        active: online && keying,
        status: !online ? "× NO SIGNAL" : keying ? "▶ KEYING" : !mine && dec ? "▲ SENT" : "■ LISTENING",
        foot: mine ? "THIS STATION" : "REMOTE STATION",
      };
    }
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
    return {
      ...base,
      active: mine,
      status: mine ? "▶ ON AIR" : "■ LISTENING",
      foot: mine ? "YOUR TURN" : "STANDBY",
    };
  };

  const promptAgent = me ?? (dec ? other(dec.from) : state.turn);
  const locked = me === null && !!dec;
  const asking = me !== null && line === "verify";
  const hint = locked
    ? "INPUT LOCKED UNTIL DECRYPTED"
    : asking
      ? "MATCH / CUT"
      : `${state.draft.length}/${MAX_LEN}   ${me === null || line === "open" ? "ENTER = SEND" : "HOLD UNTIL VERIFIED"}`;
  const linkText =
    notice ??
    (me === null
      ? null
      : link.retired
        ? `AGENT ${me} MOVED TO ANOTHER SCREEN`
        : !link.connected
          ? "LINK DOWN"
          : link.peer
            ? "LINK OK"
            : "SEARCHING FOR PEER");

  return (
    <Stage>
      <div className="term">
        <Header imeWarn={imeWarn} />
        <div className="term-middle">
          <AgentCard {...card("A")} />
          <MessageLog messages={state.messages} me={me} line={line} code={link.code} />
          <AgentCard {...card("B")} />
        </div>
        {me !== null && <OnAir tx={link.tx} rx={link.rx} />}
        <ComposeLine
          prompt={asking ? "VERIFY" : AGENTS[promptAgent].code}
          draft={asking ? answer : state.draft}
          locked={locked}
          hint={hint}
        />
        <PianoBar lit={lit} />
        <Footer tonePos={tone.pos} toneLen={tone.len} error={songError} link={linkText} />
      </div>
      <SongPicker {...songs} />
    </Stage>
  );
}
