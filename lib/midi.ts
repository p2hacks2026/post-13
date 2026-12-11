// 標準 MIDI ファイル(SMF)を読んで「ステップの列」にする。外部ライブラリは使わない。
// 1 ステップ = 鍵を 1 回押したときに鳴る音(の集まり)。tsdk61_song.py の load_midi_steps と同じ考え方。

export type Step = number[];

export interface MidiStepOptions {
  /** melody: 同時に始まる音のうち一番高い音だけ / chords: 同時に始まる音をまとめて */
  mode?: "melody" | "chords";
  /** chords のとき、高い方から何音まで鳴らすか */
  maxChord?: number;
  /** 何拍以内のずれを「同時」とみなすか(既定 0.06 拍 ≒ 120BPM で 0.03 秒) */
  groupBeats?: number;
}

class Reader {
  pos = 0;
  constructor(private view: DataView) {}
  get length() {
    return this.view.byteLength;
  }
  u8() {
    return this.view.getUint8(this.pos++);
  }
  u16() {
    const v = this.view.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = this.view.getUint32(this.pos);
    this.pos += 4;
    return v;
  }
  str(n: number) {
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  vlq() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  }
}

interface NoteStart {
  tick: number;
  note: number;
}

export function parseMidiSteps(buf: ArrayBuffer, opts: MidiStepOptions = {}): Step[] {
  const { mode = "melody", maxChord = 4, groupBeats = 0.06 } = opts;
  const r = new Reader(new DataView(buf));

  if (r.str(4) !== "MThd") throw new Error("MIDI ファイルではありません(MThd がない)");
  const headerLen = r.u32();
  r.u16(); // format
  const ntrks = r.u16();
  const division = r.u16();
  r.pos = 8 + headerLen;

  const tpb = division & 0x8000 ? 480 : division; // SMPTE 形式はまれなので仮の値
  const notes: NoteStart[] = [];

  for (let t = 0; t < ntrks && r.pos + 8 <= r.length; t++) {
    const id = r.str(4);
    const len = r.u32();
    const end = Math.min(r.pos + len, r.length);
    if (id !== "MTrk") {
      r.pos = end;
      continue;
    }
    let tick = 0;
    let running = 0;
    while (r.pos < end) {
      tick += r.vlq();
      let status = r.u8();
      if (status === 0xff) {
        r.u8(); // meta type
        const metaLen = r.vlq(); // r.pos += r.vlq() だと、vlq を読んだ分が足されないので分ける
        r.pos += metaLen;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const sysexLen = r.vlq();
        r.pos += sysexLen;
        continue;
      }
      let first: number;
      if (status < 0x80) {
        // ランニングステータス: 今読んだバイトはデータ
        first = status;
        status = running;
      } else {
        running = status;
        first = r.u8();
      }
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : r.u8();
      if (kind === 0x90 && second > 0 && channel !== 9) {
        notes.push({ tick, note: first });
      }
    }
    r.pos = end;
  }

  if (notes.length === 0) throw new Error("MIDI に音が見つかりませんでした");
  notes.sort((a, b) => a.tick - b.tick || b.note - a.note);

  const tol = Math.max(1, Math.round(tpb * groupBeats));
  const clusters: number[][] = [];
  let start = -Infinity;
  for (const n of notes) {
    if (n.tick - start > tol) {
      clusters.push([n.note]);
      start = n.tick;
    } else {
      clusters[clusters.length - 1].push(n.note);
    }
  }

  return clusters.map((c) => {
    const uniq = [...new Set(c)].sort((a, b) => b - a);
    return mode === "melody" ? [uniq[0]] : uniq.slice(0, maxChord);
  });
}
