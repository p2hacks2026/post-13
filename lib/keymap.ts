// 鍵盤の配置。firmware/tsdk61_esp32_ble/tsdk61_esp32_ble.ino の LAYOUT と同じ内容にしておくこと。
// MIDI ノート番号 → ESP32 が BLE キーボードとして送る文字

export const BASE_MIDI = 36; // 最低音 C2
export const TOP_MIDI = 96; // 最高音 C7(61 鍵)

export const ENTER = "\n";
export const BACKSPACE = "\b";

export const LAYOUT: Record<number, string> = {
  // 機能(左手・低い側)
  36: "?", 38: "!", 40: ",", 41: ".", 43: "-", 45: ENTER, 47: " ", 48: BACKSPACE,
  // 母音(左手)
  50: "a", 52: "i", 53: "u", 55: "e", 57: "o",
  // 子音(右手)
  67: "k", 69: "s", 71: "t", 72: "n", 74: "h", 76: "m", 77: "y", 79: "r",
  81: "w", 83: "g", 84: "z", 86: "d", 88: "b", 89: "p", 91: "j",
  // 予備
  93: "x", 95: "f",
};

const CHAR_TO_MIDI: Record<string, number> = Object.fromEntries(
  Object.entries(LAYOUT).map(([midi, ch]) => [ch, Number(midi)]),
);

/** 文字 → その文字を送る鍵の MIDI ノート(配置にない文字は undefined) */
export function midiForChar(ch: string): number | undefined {
  return CHAR_TO_MIDI[ch.toLowerCase()];
}

/** 鍵盤に表示するラベル */
export function labelForMidi(midi: number): string {
  const ch = LAYOUT[midi];
  if (ch === undefined) return "";
  if (ch === ENTER) return "ENT";
  if (ch === BACKSPACE) return "DEL";
  if (ch === " ") return "SPC";
  return ch.toUpperCase();
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

export interface PianoKey {
  midi: number;
  black: boolean;
  label: string;
  /** 白鍵なら自分の番号、黒鍵なら左隣の白鍵の次の番号(= 境目の位置) */
  whiteIndex: number;
}

export const WHITE_KEY_COUNT = 36;

export const PIANO_KEYS: PianoKey[] = (() => {
  const keys: PianoKey[] = [];
  let wi = 0;
  for (let m = BASE_MIDI; m <= TOP_MIDI; m++) {
    const black = BLACK_PCS.has(m % 12);
    keys.push({ midi: m, black, label: labelForMidi(m), whiteIndex: wi });
    if (!black) wi++;
  }
  return keys;
})();

/**
 * keydown の e.key を、アプリが扱う 1 文字に直す。扱わないキーは null。
 * BLE キーボード(ESP32)からも PC のキーボードからも同じように届く。
 */
export function charFromKey(key: string): string | null {
  if (key === "Enter") return ENTER;
  if (key === "Backspace") return BACKSPACE;
  if (key === " " || key === "Spacebar") return " ";
  if (key.length === 1 && /[a-zA-Z0-9?!,.\-]/.test(key)) return key.toLowerCase();
  return null;
}
