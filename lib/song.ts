// どの鍵を押しても、曲の「次の音」を鳴らす。tsdk61_song.py の Engine.press / release と同じ動き。

import { parseMidiSteps, type MidiStepOptions, type Step } from "./midi";
import type { PianoEngine, Voice } from "./engine";

export class SongPlayer {
  private pos = 0;
  private held = new Map<string, Voice[]>();

  constructor(
    private synth: PianoEngine,
    private steps: Step[],
  ) {}

  static async load(synth: PianoEngine, url: string, opts?: MidiStepOptions) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`曲を読み込めませんでした: ${url}`);
    const steps = parseMidiSteps(await res.arrayBuffer(), opts);
    return new SongPlayer(synth, steps);
  }

  /** 曲を差し替える。押している鍵の音を止めて、位置を 0 に戻す */
  setSteps(steps: Step[]) {
    this.releaseAll();
    this.steps = steps;
    this.pos = 0;
  }

  get position() {
    return this.pos;
  }
  get length() {
    return this.steps.length;
  }

  /** id: 押した鍵を区別する値(KeyboardEvent.code)。離すときに同じ id で release を呼ぶ */
  press(id: string) {
    if (this.held.has(id) || this.steps.length === 0) return;
    const step = this.steps[this.pos];
    this.pos = (this.pos + 1) % this.steps.length;
    this.held.set(
      id,
      step.map((n) => this.synth.noteOn(n)),
    );
  }

  release(id: string) {
    const vs = this.held.get(id);
    if (!vs) return;
    this.held.delete(id);
    vs.forEach((v) => v.release());
  }

  releaseAll() {
    for (const id of [...this.held.keys()]) this.release(id);
  }

  reset() {
    this.releaseAll();
    this.pos = 0;
  }
}
