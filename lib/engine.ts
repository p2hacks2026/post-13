// 音を鳴らすエンジンの共通の形。SongPlayer はこれだけを知っていればよい。
// 実装: PianoSynth(Web Audio の内蔵シンセ) / MidiPiano(Windows 標準の GM 音源)

export interface Voice {
  /** 鍵を離したときに呼ぶ。短く押されても、最低 MIN_NOTE_LEN 秒は音を伸ばす */
  release(): void;
}

export interface PianoEngine {
  /** ブラウザは操作があるまで音を出せないので、最初のキー入力で呼ぶ */
  resume(): Promise<void>;
  noteOn(note: number, velocity?: number): Voice;
}

/** 短く押しても最低これだけは伸ばす(BLE キーボードは押してすぐ離すため)。秒 */
export const MIN_NOTE_LEN = 0.6;
