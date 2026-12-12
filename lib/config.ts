// 撮影に合わせて変えたい値は、ここにまとめておく

export type AgentId = "A" | "B";

export const AGENTS: Record<AgentId, { label: string; code: string }> = {
  A: { label: "AGENT A", code: "NOCTURNE" },
  B: { label: "AGENT B", code: "K-17" },
};

export const FIRST_TURN: AgentId = "A";

export const HEADER_TITLE = "SVYAZ-7 :: SECURE LINE 07";
export const CHANNEL = "CH#07";
export const FREQUENCY = "7.215MHz";

/** 1 通の最大文字数(画面の 1 行に収まる長さ) */
export const MAX_LEN = 40;

/** ログに残す件数(古いものから消える) */
export const LOG_LIMIT = 200;

/** 通信するとき、フレームを流す間隔(ミリ秒)。短くすると早く届くが、Supabase の利用枠を早く使う */
export const FRAME_INTERVAL_MS = 1000;

/** 曲。public/ に置いた MIDI ファイルのパス */
export const SONG_URL = "/songs/senmeri.mid";
export const SONG_MODE: "melody" | "chords" = "melody";

/** 解読アニメーションの長さ(ミリ秒) = 基本 + 1 文字あたり */
export const DECRYPT_BASE_MS = 1400;
export const DECRYPT_PER_CHAR_MS = 45;
/** 解読中の表示を更新する間隔(ミリ秒)。カメラ越しにちらつかないよう、細かすぎない値に */
export const DECRYPT_TICK_MS = 70;

/** 押した鍵を光らせておく最短時間(BLE キーボードは押してすぐ離すため) */
export const KEY_LIGHT_MS = 220;

// ---- ピアノからの一方通行の放送(/ と /piano) ----

/** フレームを流す間隔(ミリ秒)。短くすると早く届くが、Supabase の利用枠を早く使う */
export const BROADCAST_INTERVAL_MS = 500;

/** 受信側で、弾いてから表示するまでの遅れ(ミリ秒)。フレームの間隔より長くすると、弾いたリズムのまま出せる */
export const PLAYBACK_DELAY_MS = 800;

/** 1 文字が、数字から本当の文字に変わるまでの時間(ミリ秒) */
export const REVEAL_MS = 420;

/** 最後の打鍵から、大きな表示を消して数字だけに戻すまでの時間(ミリ秒) */
export const QUIET_MS = 12_000;

/** 1 通として受け取る最大の文字数 */
export const RECEIVE_MAX_LEN = 200;
