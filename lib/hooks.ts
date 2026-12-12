import { useCallback, useEffect, useRef, useState } from "react";
import { KEY_LIGHT_MS } from "./config";
import { midiForChar } from "./keymap";

/** 登録は 1 回だけで、呼ばれるのはいつも最新の handler */
export function useWindowEvent<K extends keyof WindowEventMap>(type: K, handler: (e: WindowEventMap[K]) => void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const listener = (e: WindowEventMap[K]) => latest.current(e);
    window.addEventListener(type, listener);
    return () => window.removeEventListener(type, listener);
  }, [type]);
}

/** 入れた値が、一定の時間で null に戻る */
export function useFlash<T>(ms: number) {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const flash = useCallback(
    (next: T) => {
      setValue(next);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setValue(null), ms);
    },
    [ms],
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [value, flash] as const;
}

/** 押した鍵を少しのあいだ光らせる */
export function useLitKey() {
  const [lit, flash] = useFlash<number>(KEY_LIGHT_MS);
  const light = useCallback(
    (ch: string) => {
      const midi = midiForChar(ch);
      if (midi !== undefined) flash(midi);
    },
    [flash],
  );
  return [lit, light] as const;
}
