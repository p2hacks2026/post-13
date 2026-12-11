// 暗号っぽく見せるための表示用の関数(本当の暗号化はしていない)

const GLYPHS = "#&%@*!?$X9Q7=+<>/\\";

/** 先頭から revealed 文字までは平文、残りはでたらめな記号にする(空白はそのまま) */
export function garble(text: string, revealed: number): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    out += i < revealed || c === " " ? c : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
  }
  return out;
}

/** 進捗バーの「埋まった数」と「残りの数」。網かけ記号(▓░)は撮影でモアレになりやすいので、塗りつぶしの █ を 2 色で使う */
export function progressBlocks(p: number, width = 19) {
  const n = Math.round(Math.min(1, Math.max(0, p)) * width);
  return { done: "█".repeat(n), rest: "█".repeat(width - n) };
}

export const pad3 = (n: number) => String(n).padStart(3, "0");

export function hhmm(d = new Date()) {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function hhmmss(d = new Date()) {
  return `${hhmm(d)}:${String(d.getSeconds()).padStart(2, "0")}`;
}
