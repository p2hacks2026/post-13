// 部屋の名前(2 人だけの秘密)から、通信に使う鍵を作る。部屋の名前そのものは外に出さない。

import { hkdf } from "@noble/hashes/hkdf.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

const LABEL = "spy-terminal/v1";

export interface RoomKeys {
  /** Supabase のチャンネル名。ここから部屋の名前は読めない */
  channel: string;
  /** すべてのフレームを包む、外側の鍵 */
  outer: Uint8Array;
  /** 鍵交換に混ぜる秘密。部屋の名前を知らない人は鍵交換に割り込めない */
  psk: Uint8Array;
}

export async function deriveRoom(room: string): Promise<RoomKeys> {
  // わざと時間とメモリを使う関数にして、部屋の名前の総当たりを遅くする
  const master = await scryptAsync(utf8ToBytes(room), utf8ToBytes(LABEL), { N: 2 ** 16, r: 8, p: 1, dkLen: 32 });
  const derive = (info: string, len: number) => hkdf(sha256, master, undefined, utf8ToBytes(`${LABEL}/${info}`), len);
  return { channel: bytesToHex(derive("channel", 16)), outer: derive("outer", 32), psk: derive("psk", 32) };
}
