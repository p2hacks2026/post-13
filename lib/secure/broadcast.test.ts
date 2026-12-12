import assert from "node:assert/strict";
import test from "node:test";
import { EPOCH_FRAMES, PAYLOAD, Receiver, Transmitter } from "./broadcast";
import { channelKeys, exportPianoKey, exportReceiverKey, importPianoKey, importReceiverKey, newReceiverKey } from "./keys";
import { KeyLog, KeyReader, RESET, WINDOW, type Heard } from "./keystroke";
import { FRAME_SIZE } from "./station";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => b && new TextDecoder().decode(b);
const key = newReceiverKey();
/** ピアノ側が持つのは、書き出した鍵だけ */
const pianoKey = importPianoKey(exportPianoKey(key))!;
const typed = (h: Heard[]) => h.map((e) => (e.type === "gap" ? "~" : e.ch)).join("");

test("ピアノ側の鍵には、読むための秘密が入っていない", () => {
  assert.ok(!("secretKey" in pianoKey));
  const raw = Buffer.from(exportPianoKey(key), "base64url");
  assert.equal(raw.indexOf(Buffer.from(key.secretKey)), -1);
  assert.deepEqual(channelKeys(pianoKey), channelKeys(key));
});

test("鍵の書き出しと読み込み。途中で切れたものや壊れたものは断る", () => {
  assert.deepEqual(importReceiverKey(exportReceiverKey(key)), key);
  const s = exportPianoKey(key);
  for (const bad of ["", "x", s.slice(0, -8), s + "AAAA", (s[0] === "A" ? "B" : "A") + s.slice(1), "***"]) {
    assert.equal(importPianoKey(bad), null);
  }
});

test("途中から聴き始めても、最初の 1 フレームで読める", () => {
  const tx = new Transmitter(pianoKey, 1000);
  for (let i = 0; i < 500; i++) tx.seal(bytes("MISSED"), 1000);
  const rx = new Receiver(key);
  assert.equal(text(rx.open(tx.seal(bytes("NOW"), 1000))), "NOW");
});

test("中身があってもなくても同じ大きさで、同じものは二度と流れない", () => {
  const tx = new Transmitter(pianoKey, 1000);
  const all = [bytes(""), bytes(""), bytes("A"), bytes("X".repeat(PAYLOAD))].map((p) => tx.seal(p, 1000));
  assert.ok(all.every((f) => f.length === FRAME_SIZE));
  assert.equal(new Set(all.map((f) => Buffer.from(f).toString("hex"))).size, all.length);
  assert.throws(() => tx.seal(new Uint8Array(PAYLOAD + 1), 1000));
});

test("一定のフレームごとに鍵を作り直しても、途切れない", () => {
  const tx = new Transmitter(pianoKey, 1000);
  const rx = new Receiver(key);
  const started = tx.started;
  for (let i = 0; i < EPOCH_FRAMES + 5; i++) assert.equal(text(rx.open(tx.seal(bytes(`${i}`), 1000))), `${i}`);
  assert.ok(tx.started > started);
});

test("録音・改ざん・偽物は捨て、そのあとも聴き続けられる", () => {
  const tx = new Transmitter(pianoKey, 1000);
  const rx = new Receiver(key);
  const f = tx.seal(bytes("ONCE"), 1000);
  const broken = f.slice();
  broken[900] ^= 1;
  assert.equal(rx.open(broken), null);
  assert.equal(text(rx.open(f)), "ONCE");
  assert.equal(rx.open(f), null);

  // ページを開き直しても、どこまで聴いたかを覚えていれば録音は通らない
  const reopened = new Receiver(key, rx.heard);
  assert.equal(reopened.open(f), null);
  assert.equal(text(reopened.open(tx.seal(bytes("NEXT"), 1000))), "NEXT");

  // 公開鍵だけを知っていて、psk を知らない人
  const forger = new Transmitter({ ...pianoKey, psk: newReceiverKey().psk }, 9999);
  assert.equal(rx.open(forger.seal(bytes("FAKE"), 9999)), null);
  // psk は知っているが、別の人の公開鍵に向けた放送
  const other = newReceiverKey();
  const toOther = new Transmitter({ publicKey: other.publicKey, psk: key.psk }, 9999);
  assert.equal(rx.open(toOther.seal(bytes("OTHER"), 9999)), null);
  assert.equal(text(rx.open(tx.seal(bytes("STILL"), 1000))), "STILL");
});

test("ピアノ側の鍵を持つ人でも、流れた放送は読めない", () => {
  const f = new Transmitter(pianoKey, 1000).seal(bytes("SECRET"), 1000);
  const thief = new Receiver({ ...pianoKey, secretKey: newReceiverKey().secretKey });
  assert.equal(thief.open(f), null);
});

test("時計が戻っても、開き直したピアノの放送は新しいものとして届く", () => {
  const first = new Transmitter(pianoKey, 5000);
  const rx = new Receiver(key);
  rx.open(first.seal(bytes(""), 5000));
  const again = new Transmitter(pianoKey, 1000, first.started);
  assert.equal(text(rx.open(again.seal(bytes("BACK"), 1000))), "BACK");
});

test("フレームの 7 割が消えても、打鍵はすべて 1 回ずつ、弾いたリズムで届く", () => {
  let seed = 11;
  const lost = () => (seed = (seed * 48271) % 2147483647) % 10 < 7;
  const log = new KeyLog();
  const reader = new KeyReader();
  const line = "meet at the old bridge\b\b\b\b\b\bgate\nbring the map.\n";
  const heard: Heard[] = [];
  const pressed: number[] = [];
  let k = 0;
  for (let t = 0; t < 40_000; t += 10) {
    if (t % 130 === 0 && k < line.length) {
      log.press(line[k++], t);
      pressed.push(t);
    }
    // 受信側の時計は 77777 ミリ秒ずれていて、届くまで 50 ミリ秒かかる
    if (t % 500 === 0 && !lost()) heard.push(...reader.unpack(log.pack(t), t + 50 + 77_777));
  }
  assert.equal(typed(heard), line);
  heard.forEach((e, i) => assert.ok(e.type === "key" && Math.abs(e.at - (pressed[i] + 50 + 77_777)) <= 10));
});

test("長く聞こえなかったときは、抜けがあると分かる", () => {
  const log = new KeyLog();
  const reader = new KeyReader();
  log.press("a", 0);
  assert.equal(typed(reader.unpack(log.pack(0), 0)), "a");
  for (let i = 0; i < WINDOW + 1; i++) log.press("b", 0);
  assert.equal(typed(reader.unpack(log.pack(0), 0)), "~" + "b".repeat(WINDOW));
  assert.equal(typed(reader.unpack(log.pack(0), 0)), "");
});

test("ピアノ側が開き直されても、やり直しても、続きを読める。扱わない文字や壊れた中身は無視する", () => {
  const reader = new KeyReader();
  const a = new KeyLog();
  for (const c of "abc") a.press(c, 0);
  reader.unpack(a.pack(0), 0);
  const b = new KeyLog();
  for (const c of ["x", "é", RESET, "y"]) b.press(c, 0);
  assert.equal(typed(reader.unpack(b.pack(0), 0)), `x${RESET}y`);
  for (const bad of [new Uint8Array(0), new Uint8Array(5), new Uint8Array(14), b.pack(0).slice(0, -1)]) {
    assert.deepEqual(reader.unpack(bad, 0), []);
  }
});
