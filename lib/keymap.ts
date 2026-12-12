// 鍵盤の配置。firmware/tsdk61_esp32_ble/tsdk61_esp32_ble.ino の LAYOUT と同じ内容にしておくこと。
// MIDI ノート番号 → ESP32 が BLE キーボードとして送る文字

export const BASE_MIDI = 36; // 最低音 C2
export const TOP_MIDI = 96; // 最高音 C7(61 鍵)

export const ENTER = "\n";
export const BACKSPACE = "\b";

// 英語の文字の出現頻度(Norvig, Mayzner Revisited: https://norvig.com/mayzner.html)にもとづく配置。
//   - 頻度の高い文字を、左右それぞれの手の中央に置く(頻度が二山になる)。ピークは左手 e、右手 t
//   - 左手は母音と y g c f p、右手は子音。左右の負担はおよそ 50% ずつ(黒鍵を含めて 51.5% / 48.5%)
//   - 空白(SPC)は中央(F4)。その左が DEL、右が ENT
//   - 頻度の低い文字(k v / j q z x)は黒鍵
// 白鍵(F4 = 65 が中央):
//   ? ! , .  y g u i a [e] o c f p  _ _  DEL SPC ENT  _ _  b w d r s [t] n h l m  _ -
export const LAYOUT: Record<number, string> = {
  // 記号(左端)
  36: "?", 38: "!", 40: ",", 41: ".",
  // 左手: 中央(e)から外へ向かって頻度が下がる
  43: "y", 45: "g", 47: "u", 48: "i", 50: "a", 52: "e", 53: "o", 55: "c", 57: "f", 59: "p",
  // 中央: 削除・空白・確定
  64: BACKSPACE, 65: " ", 67: ENTER,
  // 右手: 中央(t)から外へ向かって頻度が下がる
  72: "b", 74: "w", 76: "d", 77: "r", 79: "s", 81: "t", 83: "n", 84: "h", 86: "l", 88: "m",
  // 記号(右端)
  91: "-",
  // 黒鍵(頻度の低い文字)
  44: "k", 46: "v", // 左手側
  73: "j", 75: "q", 85: "z", 87: "x", // 右手側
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
