import assert from "node:assert/strict";
import test, { before } from "node:test";
import { Courier, type CourierEvent } from "./courier";
import { deriveRoom, isStrongRoom, newRoom, type RoomKeys } from "./room";
import { FRAME_SIZE } from "./frame";
import { PAYLOAD_SIZE, Station, type Role } from "./station";

let keys: RoomKeys;
before(async () => {
  keys = await deriveRoom("test-room");
});
const empty = new Uint8Array();
const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => b && new TextDecoder().decode(b);

/** 照合が済んだ 2 人の伝令 */
function couriers() {
  const c = [new Courier(40), new Courier(40)];
  for (const x of c) x.verified = x.peerVerified = true;
  return c;
}

/** 鍵交換が済んだ 2 局。sent には流れたフレームがすべて入る */
function pair(t = 1000) {
  const a = new Station(keys, "A", t);
  const b = new Station(keys, "B", t);
  const sent: Uint8Array[] = [];
  for (let i = 0; i < 4; i++) {
    const fb = b.seal(empty);
    const fa = a.seal(empty);
    sent.push(fb, fa);
    a.open(fb, t);
    b.open(fa, t);
  }
  return { a, b, sent };
}

test("鍵交換が済み、照合コードが一致する", () => {
  const { a, b } = pair();
  assert.ok(a.secure && b.secure);
  assert.match(a.code!, /^\d{5}( \d{5}){5}$/);
  assert.equal(a.code, b.code);
  assert.notEqual(a.code, pair().a.code);
  assert.equal(text(b.open(a.seal(bytes("HELLO")), 1000)), "HELLO");
  assert.equal(text(a.open(b.seal(bytes("ROGER")), 1000)), "ROGER");
});

test("鍵交換・会話・ダミーのどれも同じ大きさで、同じものは二度と流れない", () => {
  const { a, sent } = pair();
  const all = [...sent, a.seal(empty), a.seal(empty), a.seal(bytes("X".repeat(PAYLOAD_SIZE)))];
  assert.ok(all.every((f) => f.length === FRAME_SIZE));
  assert.equal(new Set(all.map((f) => Buffer.from(f).toString("hex"))).size, all.length);
  assert.throws(() => a.seal(new Uint8Array(PAYLOAD_SIZE + 1)));
});

test("フレームが抜けても続きを読める", () => {
  const { a, b } = pair();
  for (let i = 0; i < 50; i++) a.seal(bytes("LOST"));
  assert.equal(text(b.open(a.seal(bytes("OK")), 1000)), "OK");
});

test("使い回し・改ざん・部屋違いは捨て、そのあとも会話は続く", async () => {
  const { a, b } = pair();
  const f = a.seal(bytes("ONCE"));
  const broken = f.slice();
  broken[700] ^= 1;
  assert.equal(b.open(broken, 1000), null);
  assert.equal(text(b.open(f, 1000)), "ONCE");
  assert.equal(b.open(f, 1000), null);
  assert.equal(b.open(new Uint8Array(10), 1000), null);
  const stranger = new Station(await deriveRoom("other-room"), "A", 9999);
  assert.equal(b.open(stranger.seal(empty), 1000), null);
  assert.equal(text(b.open(a.seal(bytes("NEXT")), 1000)), "NEXT");
});

test("録音した鍵交換を流されても、今の会話は切れない", () => {
  const old = pair(1000);
  const { a, b, sent } = pair(5000);
  for (const f of [...old.sent, ...sent]) {
    a.open(f, 5000);
    b.open(f, 5000);
  }
  assert.ok(!a.retired && !b.retired);
  assert.equal(text(b.open(a.seal(bytes("STILL HERE")), 5000)), "STILL HERE");
});

for (const role of ["A", "B"] as Role[]) {
  test(`${role} が開き直すと、新しい鍵でつながり直す`, () => {
    const first = pair();
    const code = first.a.code;
    const s = { A: first.a, B: first.b };
    s[role] = new Station(keys, role, 2000);
    for (let i = 0; i < 6; i++) {
      s.A.open(s.B.seal(empty), 2000);
      s.B.open(s.A.seal(empty), 2000);
    }
    assert.ok(s.A.secure && s.B.secure);
    assert.equal(s.A.code, s.B.code);
    assert.notEqual(s.A.code, code);
  });
}

test("同じ役が 2 つあれば、後から開いた方が残る", () => {
  const { a } = pair(1000);
  const newer = new Station(keys, "A", 2000);
  newer.open(a.seal(empty), 2000);
  a.open(newer.seal(empty), 2000);
  assert.ok(a.retired && !newer.retired);
});

test("半分のフレームが消える回線で、途中で B が開き直しても、全文が 1 回ずつ順番どおりに届く", () => {
  let seed = 7;
  const lost = () => (seed = (seed * 48271) % 2147483647) % 2 === 0;
  const a = new Station(keys, "A", 0);
  let b = new Station(keys, "B", 0);
  const [ca, cb] = couriers();
  const got: { a: CourierEvent[]; b: CourierEvent[] } = { a: [], b: [] };
  const lines = (n: string) => Array.from({ length: 20 }, (_, i) => `${n}${i} ${"Z".repeat(30)}`);
  for (let t = 0; t < 400; t++) {
    if (t < 20) {
      ca.send(lines("A")[t], "12:00"); // 同時に送り合う
      cb.send(lines("B")[t], "12:00");
    }
    if (t === 30) b = new Station(keys, "B", t * 1000); // 鍵だけ作り直す
    const fa = a.seal(ca.pack());
    const fb = b.seal(cb.pack());
    if (!lost()) {
      const p = b.open(fa, t * 1000);
      if (p) got.b.push(...cb.unpack(p));
    }
    if (!lost()) {
      const p = a.open(fb, t * 1000);
      if (p) got.a.push(...ca.unpack(p));
    }
  }
  const texts = (e: CourierEvent[]) => e.flatMap((x) => (x.type === "letter" ? [x.letter.text] : []));
  const acked = (e: CourierEvent[]) => e.flatMap((x) => (x.type === "delivered" ? x.ids : [])).length;
  assert.deepEqual(texts(got.b), lines("A"));
  assert.deepEqual(texts(got.a), lines("B"));
  assert.equal(acked(got.a), 20);
  assert.equal(acked(got.b), 20);
});

test("やり直しは未達の文を取り消して 1 回だけ届き、不正な中身は無視する", () => {
  const [a, b] = couriers();
  a.send("GONE", "12:00");
  a.reset();
  assert.deepEqual(b.unpack(a.pack()), [{ type: "reset" }]);
  assert.deepEqual(b.unpack(a.pack()), []);
  for (const bad of ["", "null", "[]", '{"v":true,"m":[null,{"id":"x"},{"id":"aaaaaaaaaaaa","text":5}]}', `{"v":true,"m":[{"id":"bbbbbbbbbbbb","text":"${"Z".repeat(41)}","time":"12:00"}]}`]) {
    assert.deepEqual(b.unpack(bytes(bad)), []);
  }
});

test("2 人とも照合するまで、文は外に出ず、届いても受け取らない", () => {
  const a = new Courier(40);
  const b = new Courier(40);
  const swap = () => [b.unpack(a.pack()), a.unpack(b.pack())].flat();
  a.send("SECRET", "12:00");
  a.typing = true;
  assert.ok(!text(a.pack())!.includes("SECRET"));
  assert.deepEqual(swap(), []);

  a.verified = true; // 片方だけ
  assert.deepEqual([...swap(), ...swap()], []);
  assert.ok(!text(a.pack())!.includes("SECRET"));
  const forged = bytes('{"v":true,"m":[{"id":"cccccccccccc","text":"FAKE","time":"12:00"}]}');
  assert.deepEqual(b.unpack(forged), []); // b はまだ照合していない

  b.verified = true;
  const got = [...swap(), ...swap()];
  assert.deepEqual(got.flatMap((e) => (e.type === "letter" ? [e.letter.text] : [])), ["SECRET"]);

  a.send("LATER", "12:00");
  a.verified = false; // 相手が替わって、コードが変わった
  assert.ok(!text(a.pack())!.includes("LATER"));
});

test("部屋の名前は自動で作ったものだけを受け付ける", () => {
  const rooms = Array.from({ length: 1000 }, newRoom);
  assert.ok(rooms.every((r) => r.length === 22 && isStrongRoom(r)));
  assert.equal(new Set(rooms).size, rooms.length);
  for (const weak of ["", "spy", "otonari-8f3k2", "A".repeat(65), "あ".repeat(30), "a b".repeat(10)]) assert.ok(!isStrongRoom(weak));
});
