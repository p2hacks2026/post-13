import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

const step = (key: Uint8Array, label: number) => hmac(sha256, key, Uint8Array.of(label));

/** 一方向にしか進まない鍵の列。進めたあとの鍵から、前の鍵は計算できない */
export class Chain {
  n = 0;
  constructor(private key: Uint8Array) {}

  /** n 番の鍵を見る。commit を呼ぶまで列は進まない */
  peek(n: number): { messageKey: Uint8Array; commit: () => void } {
    let key = this.key;
    for (let i = this.n; i < n; i++) key = step(key, 2);
    return {
      messageKey: step(key, 1),
      commit: () => {
        this.key = step(key, 2);
        this.n = n + 1;
      },
    };
  }
}
