import { useCallback, useEffect, useRef, useState } from "react";
import { SONG_MODE, SONG_URL } from "./config";
import type { PianoEngine } from "./engine";
import { useWindowEvent } from "./hooks";
import { SamplePiano } from "./samplePiano";
import { SongPlayer } from "./song";
import { PianoSynth } from "./synth";
import { useSongLibrary } from "./useSongLibrary";

async function createEngine(): Promise<PianoEngine> {
  try {
    return await SamplePiano.create();
  } catch (e) {
    console.warn("ピアノの録音を読み込めないので、内蔵シンセを使います", e);
    return new PianoSynth();
  }
}

const keyId = (e: KeyboardEvent) => e.code || e.key;

/** 鍵を押すたびに曲を 1 音進める。音源は先に読み込んでおき、最初のキー入力で鳴らせるようにする */
export function useSong({ pickerEnabled }: { pickerEnabled: boolean }) {
  const engine = useRef<PianoEngine | null>(null);
  const song = useRef<SongPlayer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tone, setTone] = useState({ pos: 0, len: 0 });

  const showTone = useCallback(() => {
    if (song.current) setTone({ pos: song.current.position, len: song.current.length });
  }, []);

  const picker = useSongLibrary({
    enabled: pickerEnabled && !loading,
    apply: (steps) => {
      song.current?.setSteps(steps);
      showTone();
    },
    onOpen: () => song.current?.releaseAll(),
  });
  const { loadLast } = picker;

  useEffect(() => {
    let cancelled = false;
    const prepare = async () => {
      const piano = await createEngine();
      const last = await loadLast();
      const player = last ? new SongPlayer(piano, last) : await SongPlayer.load(piano, SONG_URL, { mode: SONG_MODE });
      if (cancelled) return;
      engine.current = piano;
      song.current = player;
      showTone();
    };
    prepare()
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
      song.current?.releaseAll();
      song.current = null;
    };
  }, [loadLast, showTone]);

  useWindowEvent("keyup", (e) => song.current?.release(keyId(e)));
  useWindowEvent("blur", () => song.current?.releaseAll());

  const resume = () => void engine.current?.resume();
  return {
    loading,
    error,
    tone,
    picker,
    resume,
    press: (e: KeyboardEvent) => {
      resume();
      song.current?.press(keyId(e));
      showTone();
    },
    reset: useCallback(() => {
      song.current?.reset();
      showTone();
    }, [showTone]),
  };
}
