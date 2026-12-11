// ピアノ風の音を Web Audio で作る(外部の音源ファイルは使わない。撮影現場がオフラインでも鳴る)。
// tsdk61_song.py の Engine と同じ作り: 倍音を重ね、高い音ほど早く減衰する。

const HARM = [1.0, 0.55, 0.32, 0.2, 0.12, 0.07];
const NOTE_GAIN = 0.22;
const ATTACK = 0.004; // 秒
const MIN_LEN = 0.6; // 短く押しても最低これだけは伸ばす(BLE キーボードは押してすぐ離すため)
const RELEASE = 0.08; // 離したあとの減衰の時定数(秒)

export interface Voice {
  env: GainNode;
  oscs: OscillatorNode[];
  start: number;
}

export class PianoSynth {
  readonly ctx: AudioContext;
  private out: AudioNode;

  constructor() {
    const Ctx: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: "interactive" });
    const master = this.ctx.createGain();
    master.gain.value = 0.7;
    // 和音で音が割れないように、やわらかいリミッタを通す
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    master.connect(comp).connect(this.ctx.destination);
    this.out = master;
  }

  /** ブラウザは操作があるまで音を出せないので、最初のキー入力で呼ぶ */
  async resume() {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  noteOn(note: number, velocity = 1): Voice {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const freq = 440 * 2 ** ((note - 69) / 12);
    const tau = Math.min(3.5, Math.max(0.5, 2.5 * Math.sqrt(261.6 / freq)));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(NOTE_GAIN * velocity, t + ATTACK);
    env.gain.setTargetAtTime(0, t + ATTACK, tau);
    env.connect(this.out);

    const oscs: OscillatorNode[] = [];
    HARM.forEach((amp, i) => {
      const f = freq * (i + 1);
      if (f >= 9000) return;
      const osc = ctx.createOscillator();
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = amp;
      osc.connect(g).connect(env);
      osc.start(t);
      osc.stop(t + Math.min(12, tau * 7));
      oscs.push(osc);
    });
    return { env, oscs, start: t };
  }

  noteOff(v: Voice) {
    const at = Math.max(this.ctx.currentTime, v.start + MIN_LEN);
    v.env.gain.setTargetAtTime(0, at, RELEASE);
    for (const o of v.oscs) {
      try {
        o.stop(at + RELEASE * 8);
      } catch {
        // すでに止まっている
      }
    }
  }
}
