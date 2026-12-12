import assert from "node:assert/strict";
import test from "node:test";
import { Playback } from "./playback";

test("フレームの境目をまたいだ、ほぼ同時の打鍵も前後しない", async () => {
  const out: number[] = [];
  const p = new Playback();
  const t0 = performance.now();
  const total = 300;
  let n = 0;
  // 1 回に数個ずつ、処理の遅れを挟みながら、出す時刻がほとんど同じものを足していく
  while (n < total) {
    const t = performance.now();
    while (performance.now() - t < 1.5); // 復号などにかかる時間
    for (let i = 0; i < 5; i++) {
      const k = n++;
      p.add(t0 + 40 + Math.floor(k / 20) * 10 - (k % 3), () => out.push(k));
    }
    await new Promise((r) => setTimeout(r, 1));
  }
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(out, Array.from({ length: total }, (_, i) => i));
});

test("間隔を保ち、消したあとは出さない", async () => {
  const at: number[] = [];
  const p = new Playback();
  const t = performance.now();
  for (const d of [50, 150, 300]) p.add(t + d, () => at.push(performance.now() - t));
  await new Promise((r) => setTimeout(r, 220));
  p.clear();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(at.length, 2);
  assert.ok(at[0] >= 50 && at[1] >= 150 && at[1] - at[0] < 160);
});
