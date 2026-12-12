"use client";

import { useSyncExternalStore } from "react";
import Terminal from "./Terminal";

const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};
// # より後ろは Web サーバーに送られないので、部屋の名前はそこに書く(? でも動くが、サーバーに見える)
const address = () => window.location.hash.slice(1) || window.location.search.slice(1);

// URL の指定から、1 台で動かすか、離れた相手と通信するかを決める。
//   /                        1 台で 2 人が交互に打つ(通信しない)
//   /#room=NAME&agent=A      離れた相手と通信する(相手は agent=B で開く)
export default function RemoteTerminal() {
  const addr = useSyncExternalStore(subscribe, address, () => null);
  if (addr === null) return null; // URL はブラウザでしか分からない

  const params = new URLSearchParams(addr);
  const room = params.get("room");
  const agent = params.get("agent");
  if (room === null && agent === null) return <Terminal key={addr} remote={null} />;

  const me = agent?.toUpperCase();
  if (room === null || !/^[\w-]{1,64}$/.test(room) || (me !== "A" && me !== "B")) {
    return <Terminal key={addr} remote={null} configError="BAD ADDRESS. USE /#room=NAME&agent=A (OR agent=B)" />;
  }
  return <Terminal key={addr} remote={{ room, me }} />;
}
