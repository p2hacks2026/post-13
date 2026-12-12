"use client";

import { useEffect, useReducer, useState } from "react";
import { hhmm } from "@/lib/cipher";
import { AGENTS, DECRYPT_TICK_MS, MAX_LEN, type AgentId } from "@/lib/config";
import { useFlash, useLitKey, useWindowEvent } from "@/lib/hooks";
import { BACKSPACE, ENTER, charFromKey } from "@/lib/keymap";
import type { LinkStatus } from "@/lib/link";
import { newRoom } from "@/lib/secure/room";
import { canType, decryptingMessage, initialState, other, reducer, type TermState } from "@/lib/terminalState";
import { useLink, type Line } from "@/lib/useLink";
import { useSong } from "@/lib/useSong";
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
const BOOT_END_MS = 700;
const ANSWER_MAX_LEN = 10;

interface Props {
  /** null なら 1 台だけで、2 人が交互に打つ */
  remote: { room: string; me: AgentId } | null;
  configError?: string;
}

export default function Terminal({ remote, configError }: Props) {
  const me = remote?.me ?? null;
  const [state, dispatch] = useReducer(reducer, me, initialState);
  const [answer, setAnswer] = useState("");
  const [imeWarn, setImeWarn] = useState(false);
  const [lit, light] = useLitKey();
  const [notice, say] = useFlash<string>(3000);
  const song = useSong({ pickerEnabled: state.phase === "main" });

  const typing = state.draft !== "";
  const dec = decryptingMessage(state);
  const link = useLink({
    remote,
    typing,
    lastRead:
      state.phase === "main" ? state.messages.findLast((m) => m.from !== me && m.progress >= 1)?.id : undefined,
    onEvent: (e) => {
      if (e.type === "reset") song.reset();
      dispatch(e.type === "letter" ? { type: "receive", ...e.letter } : e);
    },
  });
  const { status, line } = link;
  const asking = me !== null && line === "verify";
  const fatal = configError ?? link.error;

  // 相手が替わったら、打ちかけの答えは捨てる
  useEffect(() => setAnswer(""), [status.code]);

  const send = () => {
    const text = state.draft.trim();
    if (!canType(state) || !text) return;
    if (me !== null && line !== "open") return;
    const time = hhmm();
    dispatch({ type: "send", id: link.send(text, time) ?? String(performance.now()), time });
  };

  const submit = () => {
    if (!asking) {
      send();
      return;
    }
    if (answer === "MATCH") link.verify();
    if (answer === "CUT") link.hangUp();
    setAnswer("");
  };

  const type = (ch: string) => {
    if (ch === ENTER) submit();
    else if (!asking) dispatch({ type: "type", ch });
    else if (ch === BACKSPACE) setAnswer(answer.slice(0, -1));
    else setAnswer((answer + ch.toUpperCase()).slice(0, ANSWER_MAX_LEN));
  };

  const copyInvite = async () => {
    if (!remote) return;
    const to = other(remote.me);
    const url = new URL(window.location.href);
    url.hash = `room=${remote.room}&agent=${to}`;
    try {
      await navigator.clipboard.writeText(url.href);
      say(`INVITE LINK FOR AGENT ${to} COPIED`);
    } catch {
      say("COPY FAILED. COPY THE ADDRESS BAR");
    }
  };

  // PC のキーボードだけにあるキー。曲は進まない
  const controls: Record<string, () => void> = {
    F1: () => {},
    F2: () => {
      // 会話の途中で誤って切らないよう、起動画面か、切ったあとだけ
      if (state.phase !== "boot" && line !== "cut") return;
      window.location.assign(`${window.location.pathname}#room=${newRoom()}&agent=A`);
    },
    F3: () => void copyInvite(),
    F5: () => {},
    F7: () => dispatch({ type: "switchTurn" }),
    F8: () => {
      song.reset();
      link.reset();
      dispatch({ type: "reset" });
    },
    F9: () => dispatch({ type: "clearDraft" }),
    F10: submit,
  };

  useWindowEvent("keydown", (e) => {
    if (e.isComposing || e.key === "Process") {
      setImeWarn(true);
      return;
    }
    const control = controls[e.key];
    if (control) {
      e.preventDefault();
      control();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (state.phase === "boot") {
      e.preventDefault();
      if (fatal) return;
      song.resume();
      dispatch({ type: "bootStart" });
      return;
    }
    const ch = charFromKey(e.key);
    if (state.phase !== "main" || ch === null) return;
    e.preventDefault();
    if (e.repeat) return;
    setImeWarn(false);
    song.press(e);
    light(ch);
    type(ch);
  });

  const bootLines = [
    "INITIALIZING CIPHER MODULE ...... OK",
    `LOADING TONE SEQUENCE ........... ${song.tone.len ? `${song.tone.len} STEPS` : "----"}`,
    `HANDSHAKE CH#07 7.215MHz ........ ${me === null || status.connected ? "OK" : "NO CARRIER"}`,
    me === null || status.peer ? "LINK ESTABLISHED" : "AWAITING REMOTE STATION",
  ];
  const booted = state.bootLine >= bootLines.length;
  useEffect(() => {
    if (state.phase !== "booting") return;
    const next = () => dispatch({ type: booted ? "bootDone" : "bootLine" });
    const id = window.setTimeout(next, booted ? BOOT_END_MS : BOOT_LINE_MS);
    return () => window.clearTimeout(id);
  }, [state.phase, state.bootLine, booted]);

  // 起動画面のあいだに届いた文は、開いてから解読する
  const decrypting = dec !== undefined && state.phase === "main";
  useEffect(() => {
    if (!decrypting) return;
    const id = window.setInterval(() => dispatch({ type: "tick", ms: DECRYPT_TICK_MS }), DECRYPT_TICK_MS);
    return () => window.clearInterval(id);
  }, [decrypting]);

  if (state.phase !== "main") {
    const keys = me
      ? `F3 = COPY INVITE LINK FOR AGENT ${other(me)}   F2 = NEW LINE`
      : "F2 = NEW SECURE LINE FOR TWO STATIONS";
    return (
      <Stage>
        <BootScreen
          started={state.phase === "booting"}
          blocked={fatal !== null}
          lines={bootLines.slice(0, state.bootLine)}
          error={fatal ?? song.error}
          hint={notice ?? keys}
        />
        <SongPicker {...song.picker} />
      </Stage>
    );
  }

  const card = (id: AgentId) => (me ? remoteCard(id, me, state, status) : localCard(id, state));
  const locked = me === null && dec !== undefined;
  const speaker = me ?? (dec ? other(dec.from) : state.turn);

  return (
    <Stage>
      <div className="term">
        <Header imeWarn={imeWarn} />
        <div className="term-middle">
          <AgentCard {...card("A")} />
          <MessageLog messages={state.messages} me={me} line={line} code={status.code} />
          <AgentCard {...card("B")} />
        </div>
        {me && <OnAir tx={status.tx} rx={status.rx} />}
        <ComposeLine
          prompt={asking ? "VERIFY" : AGENTS[speaker].code}
          draft={asking ? answer : state.draft}
          locked={locked}
          hint={composeHint(state, line, locked)}
        />
        <PianoBar lit={lit} />
        <Footer
          tonePos={song.tone.pos}
          toneLen={song.tone.len}
          error={song.error}
          link={notice ?? (me && linkText(me, status))}
        />
      </div>
      <SongPicker {...song.picker} />
    </Stage>
  );
}

function remoteCard(id: AgentId, me: AgentId, state: TermState, status: LinkStatus): AgentCardProps {
  const mine = id === me;
  const online = mine ? status.connected && !status.retired : status.peer;
  const keying = mine ? state.draft !== "" : status.typing;
  const card = { ...AGENTS[id], active: online && keying, foot: mine ? "THIS STATION" : "REMOTE STATION" };
  if (!online) return { ...card, status: "× NO SIGNAL" };
  if (keying) return { ...card, status: "▶ KEYING" };
  if (!mine && decryptingMessage(state)) return { ...card, status: "▲ SENT" };
  return { ...card, status: "■ LISTENING" };
}

function localCard(id: AgentId, state: TermState): AgentCardProps {
  const dec = decryptingMessage(state);
  if (dec?.from === id) return { ...AGENTS[id], active: false, status: "▲ SENT", foot: "STANDBY" };
  if (dec) return { ...AGENTS[id], active: true, status: "▼ RECEIVING", foot: "NEXT TURN" };
  if (state.turn === id) return { ...AGENTS[id], active: true, status: "▶ ON AIR", foot: "YOUR TURN" };
  return { ...AGENTS[id], active: false, status: "■ LISTENING", foot: "STANDBY" };
}

function composeHint({ me, draft }: TermState, line: Line, locked: boolean) {
  if (locked) return "INPUT LOCKED UNTIL DECRYPTED";
  if (me !== null && line === "verify") return "MATCH / CUT";
  const canSend = me === null || line === "open";
  return `${draft.length}/${MAX_LEN}   ${canSend ? "ENTER = SEND" : "HOLD UNTIL VERIFIED"}`;
}

function linkText(me: AgentId, status: LinkStatus) {
  if (status.retired) return `AGENT ${me} MOVED TO ANOTHER SCREEN`;
  if (!status.connected) return "LINK DOWN";
  return status.peer ? "LINK OK" : "SEARCHING FOR PEER";
}
