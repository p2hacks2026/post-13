// グランドピアノの録音(Salamander Grand Piano, Yamaha C5)を Web Audio で鳴らす。
// どのブラウザ・どの OS でも同じ音で鳴り、オフラインでも動く(サンプルは public/ に同梱)。
// 録音は短 3 度おき(C, D#, F#, A)に 1 つずつあり、間の音は再生速度を変えて作る。
//
// 仕様は tsdk61_song.py の `--engine gm` と同じ:
//   - 音色はグランドピアノ
//   - 強さは一定(やや強め)
//   - 短く押しても約 0.6 秒は音を伸ばす
//   - 鍵を離すと音が止まる
//
// 音源: Salamander Grand Piano V3 by Alexander Holm (CC BY 3.0)
//   https://sfzinstruments.github.io/pianos/salamander
// mp3 版の配布元: https://github.com/Tonejs/audio/tree/main/salamander
// 詳しくは public/samples/piano/CREDITS.md

import { MIN_NOTE_LEN, type PianoEngine, type Voice } from "./engine";

const BASE_URL = "/samples/piano";
/** 録音のある音。ファイル名の音名と MIDI ノート番号の対応(C4 = 60) */
const PITCH_CLASSES: Record<string, number> = { C: 0, Ds: 3, Fs: 6, A: 9 };
const OCTAVES = [2, 3, 4, 5, 6];
const SAMPLE_NAMES = [...OCTAVES.flatMap((o) => Object.keys(PITCH_CLASSES).map((n) => `${n}${o}`)), "C7"];

const VELOCITY = 0.8; // 一定の強さ(やや強め)
const RELEASE = 0.12; // 離したあとの減衰の時定数(秒)。ピアノのダンパーが落ちる感じ
const MAX_RELEASE_STOP = RELEASE * 8;

function midiOfSample(name: string): number {
  const m = /^([A-Za-z]+)(\d)$/.exec(name);
  if (!m) throw new Error(`サンプル名が不正です: ${name}`);
  return 12 * (Number(m[2]) + 1) + PITCH_CLASSES[m[1]];
}

interface Sample {
  midi: number;
  buffer: AudioBuffer;
}

export class SamplePiano implements PianoEngine {
  private out: AudioNode;

  private constructor(
    readonly ctx: AudioContext,
    private samples: Sample[],
  ) {
    // 和音で音が割れないように、やわらかいリミッタを通す(PianoSynth と同じ)
    const master = this.ctx.createGain();
    master.gain.value = 0.9;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    master.connect(comp).connect(this.ctx.destination);
    this.out = master;
  }

  /** サンプルを読み込む。失敗したら例外を投げるので、呼ぶ側で内蔵シンセに切り替える */
  static async create(): Promise<SamplePiano> {
    // ブラウザの自動再生の制限のため、AudioContext は読み込みより先に、キー入力の中で作る
    const Ctx: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx({ latencyHint: "interactive" });
    try {
      const raw = await Promise.all(
        SAMPLE_NAMES.map(async (name) => {
          const res = await fetch(`${BASE_URL}/${name}.mp3`);
          if (!res.ok) throw new Error(`ピアノの音を読み込めませんでした: ${name}`);
          return { name, data: await res.arrayBuffer() };
        }),
      );
      const samples = await Promise.all(
        raw.map(async ({ name, data }) => ({
          midi: midiOfSample(name),
          buffer: await ctx.decodeAudioData(data),
        })),
      );
      samples.sort((a, b) => a.midi - b.midi);
      return new SamplePiano(ctx, samples);
    } catch (e) {
      void ctx.close();
      throw e;
    }
  }

  /** ブラウザは操作があるまで音を出せないので、最初のキー入力で呼ぶ */
  async resume() {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  private nearest(note: number): Sample {
    let best = this.samples[0];
    for (const s of this.samples) {
      if (Math.abs(s.midi - note) < Math.abs(best.midi - note)) best = s;
    }
    return best;
  }

  noteOn(note: number, velocity = 1): Voice {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const sample = this.nearest(note);

    const src = ctx.createBufferSource();
    src.buffer = sample.buffer;
    src.playbackRate.value = 2 ** ((note - sample.midi) / 12);

    const env = ctx.createGain();
    env.gain.value = VELOCITY * velocity;
    src.connect(env).connect(this.out);
    src.start(t);
    src.onended = () => env.disconnect();

    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        const at = Math.max(ctx.currentTime, t + MIN_NOTE_LEN);
        env.gain.setTargetAtTime(0, at, RELEASE);
        try {
          src.stop(at + MAX_RELEASE_STOP);
        } catch {
          // すでに止まっている
        }
      },
    };
  }
}
