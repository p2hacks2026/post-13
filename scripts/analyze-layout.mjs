// 鍵盤配置の検証(issue #7)
//   node scripts/analyze-layout.mjs
// サンプル英文を打ったときの、文字の出現頻度・左右の手の負担・手の交互率・手の移動距離を、
// 現在の配置と、比較用の配置で計算する。lib/keymap.ts を直接読むので、LAYOUT を変えたら再実行すること。
import { LAYOUT } from "../lib/keymap.ts";

// ---------- 入力モデル(仮定) ----------
// ・左右の手: MIDI 65(F4)より低い鍵は左手、高い鍵は右手。空白(SPC)は親指で押すので、手の移動に数えない
// ・手の位置: 各手が最後に押した鍵。次に同じ手で押す鍵までの距離(白鍵の幅を 1 とする)を移動距離とする
// ・交互率: 同じ単語の中で隣り合う 2 文字のうち、左右の手が入れ替わる割合(空白・記号をはさむ組は数えない)
const CENTER = 65;

// ---------- サンプル英文 ----------
// 普通の英文: 配置そのものの性質を見る(文章は自作。特定の文献からの引用ではない)
const PROSE = `
the morning train was late again, and the platform was crowded with people who had nowhere
else to be. a small boy held his mother's hand and watched the pigeons walk between the benches.
when the doors finally opened, everyone pushed forward at once, and for a moment nobody moved.
then the line broke apart, and the quiet little station filled with the sound of footsteps.
she found a seat by the window and opened her book, but she could not read a single word.
outside, the fields rolled past, green and gold, and somewhere far away a church bell was ringing.
`;

// デモ用の文面: このアプリで実際に打つ想定の、短い暗号文風のメッセージ(英語)
const DEMO = `
the package is in the locker. meet me at midnight, bring the key!
agent seven reporting. the line is secure, and nobody followed me.
do not trust the man in the grey coat. he knows more than he says.
the signal will come at dawn. wait for my word, then move quickly.
`;

const SAMPLES = { 普通の英文: PROSE, デモ用の文面: DEMO };

// ---------- 比較する配置 ----------
// 文字 → MIDI の対応表にそろえる(空白・記号は除く。計算に使うのは a〜z だけ)
const toLetterMap = (layout) => {
  const m = {};
  for (const [midi, ch] of Object.entries(layout)) if (/^[a-z]$/.test(ch)) m[ch] = Number(midi);
  return m;
};

// Norvig, Mayzner Revisited の文字頻度(%)。https://norvig.com/mayzner.html
const FREQ = {
  e: 12.49, t: 9.28, a: 8.04, o: 7.64, i: 7.57, n: 7.23, s: 6.51, r: 6.28, h: 5.05, l: 4.07,
  d: 3.82, c: 3.34, u: 2.73, m: 2.51, f: 2.4, p: 2.14, g: 1.87, w: 1.68, y: 1.66, b: 1.48,
  v: 1.05, k: 0.54, x: 0.23, j: 0.16, q: 0.12, z: 0.09,
};
const ALPHABET = "abcdefghijklmnopqrstuvwxyz".split("");

const current = toLetterMap(LAYOUT);
// 現在の配置が使っている 26 文字分の鍵(MIDI の昇順)。比較用の配置は、この鍵に文字を割り当て直す
const slots = Object.values(current).sort((a, b) => a - b);

const assign = (letters) => Object.fromEntries(letters.map((ch, i) => [ch, slots[i]]));

// 母音と子音で分けた案(日本語ローマ字向け。#2 より前の配置。git: a90f8ea^:lib/keymap.ts)。c / l / q / v は無い
const BEFORE = {
  a: 50, i: 52, u: 53, e: 55, o: 57,
  k: 67, s: 69, t: 71, n: 72, h: 74, m: 76, y: 77, r: 79, w: 81, g: 83, z: 84, d: 86, b: 88, p: 89, j: 91,
  x: 93, f: 95,
};

const LAYOUTS = {
  "現在の配置": current,
  "アルファベット順(同じ鍵に a〜z)": assign(ALPHABET),
  "頻度順だけ(同じ鍵に、頻度の高い順に低い鍵から)": assign(Object.keys(FREQ)),
  "母音と子音で分けた案(母音が左・子音が右。日本語のローマ字向け)": BEFORE,
};

// ---------- 計算 ----------
const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
// 鍵の横位置(白鍵の幅 = 1)。黒鍵は左隣の白鍵との境目
const xOf = (() => {
  const xs = {};
  let w = 0;
  for (let m = 36; m <= 96; m++) {
    if (BLACK_PCS.has(m % 12)) xs[m] = w - 0.5;
    else xs[m] = w++;
  }
  return xs;
})();

const handOf = (midi) => (midi < CENTER ? "L" : "R");

function analyze(map, text) {
  const chars = text.toLowerCase().replace(/[^a-z ,.!?\-\n]/g, "").replace(/\s+/g, " ");
  let letters = 0, skipped = 0, left = 0, right = 0;
  let pairs = 0, alt = 0, sameHandPairs = 0;
  let travel = { L: 0, R: 0 };
  const pos = { L: null, R: null };
  let prev = null; // 直前の文字(同じ単語の中のときだけ)
  for (const ch of chars) {
    if (!/[a-z]/.test(ch)) { prev = null; continue; }
    const midi = map[ch];
    if (midi === undefined) { skipped++; prev = null; continue; }
    letters++;
    const h = handOf(midi);
    if (h === "L") left++; else right++;
    if (prev) {
      pairs++;
      if (prev.h !== h) alt++; else sameHandPairs++;
    }
    if (pos[h] !== null) travel[h] += Math.abs(xOf[midi] - pos[h]);
    pos[h] = xOf[midi];
    prev = { h };
  }
  const total = letters + skipped;
  return {
    letters,
    coverage: total ? letters / total : 0,
    leftPct: letters ? (100 * left) / letters : 0,
    rightPct: letters ? (100 * right) / letters : 0,
    altPct: pairs ? (100 * alt) / pairs : 0,
    travelPerLetter: letters ? (travel.L + travel.R) / letters : 0,
    travelL: travel.L, travelR: travel.R,
  };
}

// Norvig の頻度表だけで見た、左右の負担(文章に依らない)
function loadByFreq(map) {
  let L = 0, R = 0;
  for (const [ch, f] of Object.entries(FREQ)) {
    if (map[ch] === undefined) continue;
    if (handOf(map[ch]) === "L") L += f; else R += f;
  }
  const s = L + R;
  return { L: (100 * L) / s, R: (100 * R) / s };
}

// ---------- 出力(Markdown の表) ----------
const f1 = (n) => n.toFixed(1);

console.log("# 鍵盤配置の検証 (#7)");
console.log("");
console.log("仮定: 左手 = F4(65)より低い鍵 / 右手 = 高い鍵。SPC は親指で、手の移動に数えない。");
console.log("距離は白鍵の幅を 1 とした、同じ手で連続して押す鍵の間の距離。");
console.log("");

console.log("## 頻度表(Norvig)だけで見た左右の負担");
console.log("");
console.log("| 配置 | 左% | 右% |");
console.log("|---|---:|---:|");
for (const [name, map] of Object.entries(LAYOUTS)) {
  const l = loadByFreq(map);
  console.log(`| ${name} | ${f1(l.L)} | ${f1(l.R)} |`);
}

for (const [sname, text] of Object.entries(SAMPLES)) {
  const n = text.toLowerCase().replace(/[^a-z]/g, "").length;
  console.log("");
  console.log(`## サンプル: ${sname}(英字 ${n} 文字)`);
  console.log("");
  console.log("| 配置 | 左% | 右% | 交互率% | 移動/文字 | 対応率% |");
  console.log("|---|---:|---:|---:|---:|---:|");
  for (const [name, map] of Object.entries(LAYOUTS)) {
    const r = analyze(map, text);
    console.log(
      `| ${name} | ${f1(r.leftPct)} | ${f1(r.rightPct)} | ${f1(r.altPct)} | ${r.travelPerLetter.toFixed(2)} | ${f1(100 * r.coverage)} |`,
    );
  }
}

console.log("");
console.log("注: 交互率が高いほど手が入れ替わる。移動/文字が小さいほど手の動きが少ない。");
console.log("対応率 = サンプルの英字のうち、その配置で打てる文字の割合(母音と子音で分けた案は c / l / q / v が無い)。");
console.log("対応率が 100% 未満の配置は、打てない文字を数えていないので、他の配置と単純には比べられない。");
