// MIDI ファイルをドラッグ＆ドロップで追加し、一覧から選んで曲を切り替える。
//   ・ファイルはブラウザの中だけで読む(サーバーには送らない)。落とした曲は IndexedDB に残る
//   ・Tab で一覧を開く / ↑↓ で選ぶ / Enter で決定 / Delete で消す / Tab か Esc で閉じる
//   ・ピアノの鍵盤は Tab・矢印・Esc・Delete を送らないので、演奏中に誤って切り替わらない
//   ・一覧が開いているあいだは、ほかのキーを Terminal に渡さない(曲も文字も進まない)

import { useCallback, useEffect, useRef, useState } from "react";
import { SONG_MODE, SONG_URL } from "./config";
import { parseMidiSteps, type Step } from "./midi";
import {
  BUILTIN_ID,
  getLast,
  isMidiFile,
  listSaved,
  readSong,
  removeSong,
  saveSong,
  setLast,
  type SavedSong,
} from "./songLibrary";

export interface SongEntry {
  id: string;
  name: string;
}

export interface SongNotice {
  text: string;
  error: boolean;
}

interface Options {
  /** false のあいだは、Tab で一覧を開かない(起動画面など) */
  enabled: boolean;
  /** 曲が切り替わったとき。steps を、これから鳴らす曲にする */
  apply: (steps: Step[]) => void;
  /** 一覧を開いたとき(押している鍵の音を止めるため) */
  onOpen: () => void;
}

const NOTICE_MS = 4000;
const builtinName = SONG_URL.split("/").pop() ?? "default.mid";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function loadBuffer(id: string): Promise<ArrayBuffer> {
  if (id === BUILTIN_ID) {
    const res = await fetch(SONG_URL);
    if (!res.ok) throw new Error(`曲を読み込めませんでした: ${SONG_URL}`);
    return res.arrayBuffer();
  }
  const buf = await readSong(Number(id));
  if (!buf) throw new Error("保存した曲が見つかりません");
  return buf;
}

export function useSongLibrary(opts: Options) {
  const [saved, setSaved] = useState<SavedSong[]>([]);
  const [currentId, setCurrentId] = useState(BUILTIN_ID);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [notice, setNotice] = useState<SongNotice | null>(null);

  const entries: SongEntry[] = [
    { id: BUILTIN_ID, name: builtinName },
    ...saved.map((s) => ({ id: String(s.id), name: s.name })),
  ];

  // キー操作の中から、いちばん新しい値を読むための入れ物
  const live = useRef({ opts, entries, open, cursor, currentId });
  live.current = { opts, entries, open, cursor, currentId };

  const noticeTimer = useRef<number | undefined>(undefined);
  const say = useCallback((text: string, error = false) => {
    setNotice({ text, error });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const refresh = useCallback(async () => {
    const list = await listSaved();
    setSaved(list);
    return list;
  }, []);

  // 保存した曲の一覧を読み、最後に選んだ曲に印をつける
  useEffect(() => {
    refresh()
      .then((list) => {
        const last = getLast();
        if (last && list.some((s) => String(s.id) === last)) setCurrentId(last);
      })
      .catch(() => {
        // 保存先を開けなくても、同梱の曲では遊べる
      });
  }, [refresh]);

  /** 曲を切り替える。読めなかったら、今の曲のままにして、エラーを出す */
  const activate = useCallback(
    async (id: string, name: string, extra = "") => {
      try {
        const steps = parseMidiSteps(await loadBuffer(id), { mode: SONG_MODE });
        live.current.opts.apply(steps);
        setLast(id);
        setCurrentId(id);
        say(`SONG: ${name} (${steps.length} STEPS)${extra}`);
      } catch (e) {
        say(messageOf(e), true);
      }
    },
    [say],
  );

  /** 起動のとき、最後に選んだ保存済みの曲を返す(同梱の曲か、読めなければ null) */
  const loadLast = useCallback(async (): Promise<Step[] | null> => {
    const id = getLast();
    if (!id || id === BUILTIN_ID) return null;
    try {
      const steps = parseMidiSteps(await loadBuffer(id), { mode: SONG_MODE });
      setCurrentId(id);
      return steps;
    } catch {
      return null;
    }
  }, []);

  /** 落とされたファイルを保存して、最後の 1 曲に切り替える */
  const ingest = useCallback(
    async (files: File[]) => {
      let lastId: string | null = null;
      let lastName = "";
      const errors: string[] = [];
      for (const f of files) {
        if (!isMidiFile(f)) {
          errors.push(`NOT A MIDI FILE: ${f.name}`);
          continue;
        }
        try {
          const buf = await f.arrayBuffer();
          parseMidiSteps(buf, { mode: SONG_MODE }); // 読めるかどうか、保存の前に確かめる
          lastId = String(await saveSong(f.name, buf));
          lastName = f.name;
        } catch (e) {
          errors.push(`${f.name}: ${messageOf(e)}`);
        }
      }
      if (lastId === null) {
        if (errors.length) say(errors[0], true);
        return;
      }
      try {
        await refresh();
      } catch {
        // 一覧が更新できなくても、曲は切り替える
      }
      await activate(lastId, lastName, errors.length ? `  / ${errors.length} SKIPPED` : "");
    },
    [activate, refresh, say],
  );

  // ドラッグ＆ドロップ。ブラウザが、落としたファイルを開いてしまわないようにする
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      void ingest(Array.from(e.dataTransfer?.files ?? []));
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [ingest]);

  // 一覧のキー操作。Terminal より先に受け取る(document の capture)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const { opts: o, entries: list, open: isOpen, cursor: cur, currentId: curId } = live.current;

      if (!isOpen) {
        if (e.key !== "Tab" || !o.enabled) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        o.onOpen();
        setCursor(Math.max(0, list.findIndex((x) => x.id === curId)));
        setOpen(true);
        return;
      }

      // 開いているあいだは、すべてのキーをここで受ける
      e.preventDefault();
      e.stopPropagation();
      switch (e.key) {
        case "Tab":
        case "Escape":
          if (!e.repeat) setOpen(false);
          break;
        case "ArrowUp":
          setCursor((cur + list.length - 1) % list.length);
          break;
        case "ArrowDown":
          setCursor((cur + 1) % list.length);
          break;
        case "Enter": {
          const en = list[cur];
          if (e.repeat || !en) break;
          setOpen(false);
          void activate(en.id, en.name);
          break;
        }
        case "Delete": {
          const en = list[cur];
          if (e.repeat || !en || en.id === BUILTIN_ID) break;
          void (async () => {
            try {
              await removeSong(Number(en.id));
              const left = await refresh();
              setCursor((c) => Math.min(c, left.length));
              if (en.id === curId) await activate(BUILTIN_ID, builtinName);
            } catch (err) {
              say(messageOf(err), true);
            }
          })();
          break;
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [activate, refresh, say]);

  // 一覧を開いたまま、演奏できない画面(起動画面など)になったら閉じる
  const enabled = opts.enabled;
  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);

  return { entries, currentId, open, cursor, notice, loadLast };
}
