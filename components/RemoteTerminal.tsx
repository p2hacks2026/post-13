"use client";

import { useSyncExternalStore } from "react";
import { isStrongRoom } from "@/lib/secure/room";
import Terminal from "./Terminal";

const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};
const address = () => window.location.hash.slice(1);

// URL の指定から、1 台で動かすか、離れた相手と通信するかを決める。
//   /chat                        1 台で 2 人が交互に打つ(通信しない)
//   /chat#room=NAME&agent=A      離れた相手と通信する(相手は agent=B で開く)。NAME は F2 で作る
// 部屋の名前は 2 人だけの秘密。# より後ろは Web サーバーに送られないので、必ずそこに書く。
export default function RemoteTerminal() {
  const addr = useSyncExternalStore(subscribe, address, () => null);
  if (addr === null) return null; // URL はブラウザでしか分からない

  const refuse = (reason: string) => <Terminal key={addr} remote={null} configError={reason} />;
  if (new URLSearchParams(window.location.search).has("room")) return refuse("UNSAFE ADDRESS. ROOM NAME WAS SENT TO THE SERVER");

  const params = new URLSearchParams(addr);
  const room = params.get("room");
  const agent = params.get("agent");
  if (room === null && agent === null) return <Terminal key={addr} remote={null} />;

  const me = agent?.toUpperCase();
  if (room === null || (me !== "A" && me !== "B")) return refuse("BAD ADDRESS");
  if (!isStrongRoom(room)) return refuse("ROOM NAME IS TOO EASY TO GUESS");
  return <Terminal key={addr} remote={{ room, me }} />;
}
