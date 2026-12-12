import { hkdf } from "@noble/hashes/hkdf.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { toBase64Url } from "./base64url";

const LABEL = "spy-terminal/v1";

export interface RoomKeys {
  channel: string;
  outer: Uint8Array;
  psk: Uint8Array;
}

export const newRoom = () => toBase64Url(randomBytes(16));

/** newRoom より短い名前は、総当たりで当てられるので断る */
export const isStrongRoom = (room: string) => /^[\w-]{22,64}$/.test(room);

export async function deriveRoom(room: string): Promise<RoomKeys> {
  const master = await scryptAsync(utf8ToBytes(room), utf8ToBytes(LABEL), { N: 2 ** 16, r: 8, p: 1, dkLen: 32 });
  const derive = (info: string, size: number) => hkdf(sha256, master, undefined, utf8ToBytes(`${LABEL}/${info}`), size);
  return { channel: bytesToHex(derive("channel", 16)), outer: derive("outer", 32), psk: derive("psk", 32) };
}
