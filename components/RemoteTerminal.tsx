"use client";

import { useSearchParams } from "next/navigation";
import Terminal from "./Terminal";

// URL の指定から、1 台で動かすか、離れた相手と通信するかを決める。
// 静的サイトとして公開するので、URL はサーバーではなくブラウザで読む。
//   /                        1 台で 2 人が交互に打つ(通信しない)
//   /?room=NAME&agent=A      離れた相手と通信する(相手は agent=B で開く)
export default function RemoteTerminal() {
  const params = useSearchParams();
  const room = params.get("room");
  const agent = params.get("agent");
  if (room === null && agent === null) return <Terminal remote={null} />;

  const me = agent?.toUpperCase();
  if (room === null || !/^[\w-]{1,64}$/.test(room) || (me !== "A" && me !== "B")) {
    return <Terminal remote={null} configError="BAD ADDRESS. USE /?room=NAME&agent=A (OR agent=B)" />;
  }
  return <Terminal remote={{ room, me }} />;
}
