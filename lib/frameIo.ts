// フレームを一定の間隔で、文字列にして流すための道具

import { FRAME_SIZE } from "./secure/station";

const BASE64_SIZE = Math.ceil(FRAME_SIZE / 3) * 4;

/** 一定間隔で呼ぶ。画面が裏に回るとブラウザは通常のタイマーを間引くので、Worker の中で刻む */
export function every(ms: number, fn: () => void): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: "text/javascript" }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = fn;
    return () => worker.terminate();
  } catch {
    const id = window.setInterval(fn, ms);
    return () => window.clearInterval(id);
  }
}

export const encode = (frame: Uint8Array) => btoa(String.fromCharCode(...frame));

export function decode(v: unknown): Uint8Array | null {
  if (typeof v !== "string" || v.length !== BASE64_SIZE) return null;
  try {
    return Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
