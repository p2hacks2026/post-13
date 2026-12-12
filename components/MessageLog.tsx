import { useEffect, useRef } from "react";
import { garble, progressBlocks } from "@/lib/cipher";
import type { AgentId } from "@/lib/config";
import type { Message } from "@/lib/terminalState";

interface Props {
  messages: Message[];
  /** この画面の工作員。null なら 1 台で 2 人が使うので、左右に分けず一覧にする */
  me: AgentId | null;
  /** 照合の状態。1 台で動かすときは使わない */
  line: "exchanging" | "verify" | "waiting" | "open" | "cut";
  /** 読み合わせ用の数字 */
  code: string | null;
}

const DELIVERY = { sending: "SENDING", delivered: "DELIVERED", read: "READ" };

export default function MessageLog({ messages, me, line, code }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const last = messages[messages.length - 1]?.id;

  // 新しい文が来たら、いちばん下まで送る
  useEffect(() => {
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight });
  }, [last, line]);

  // 過去の文は PageUp / PageDown(またはホイール)で見る
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dir = e.key === "PageUp" ? -1 : e.key === "PageDown" ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      scroll.current?.scrollBy({ top: dir * 300 });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="log">
      {me === null ? (
        <span className="dim">── TRANSMISSION LOG ──</span>
      ) : (
        <div className="log-code">
          <span className="dim">X25519 + ML-KEM-768</span>
          <span>{{ exchanging: "EXCHANGING KEYS", verify: "UNVERIFIED", waiting: "UNVERIFIED", open: code, cut: "LINE CUT" }[line]}</span>
        </div>
      )}
      {me !== null && <Verify line={line} code={code} />}
      <div className="log-scroll" ref={scroll}>
        {messages.length === 0 && <span className="dim">NO TRAFFIC. AWAITING FIRST TRANSMISSION.</span>}
        {messages.map((m) => (me === null ? <Row key={m.id} m={m} /> : <Bubble key={m.id} m={m} mine={m.from === me} />))}
      </div>
    </div>
  );
}

function Verify({ line, code }: Pick<Props, "line" | "code">) {
  if (line === "cut") {
    return (
      <div className="verify">
        <span>LINE CUT. THE ROOM NAME MAY BE KNOWN TO OTHERS.</span>
        <span className="dim">F2 = NEW SECURE LINE</span>
      </div>
    );
  }
  if (line !== "verify" && line !== "waiting") return null;
  return (
    <div className="verify">
      <span className="dim">READ ALL NUMBERS TO EACH OTHER BY PHONE</span>
      <span className="verify-code">{code}</span>
      {line === "waiting" && <span>WAITING FOR PEER TO CONFIRM</span>}
      {line === "verify" && <span>ALL SAME : TYPE MATCH + ENTER</span>}
      {line === "verify" && <span>DIFFERENT : TYPE CUT + ENTER</span>}
    </div>
  );
}

const shown = (m: Message) => (m.progress < 1 ? garble(m.text, Math.floor(m.progress * m.text.length)) : m.text);

function Progress({ m, width }: { m: Message; width?: number }) {
  const bar = progressBlocks(m.progress, width);
  return (
    <>
      <span>DECRYPTING</span>
      <span>
        {bar.done}
        <span className="bar-rest">{bar.rest}</span>
      </span>
      <span>{Math.floor(m.progress * 100)}%</span>
    </>
  );
}

function Row({ m }: { m: Message }) {
  const decrypting = m.progress < 1;
  return (
    <div className="log-entry">
      <div className="log-row">
        <span className="dim">{m.time}</span>
        <span>{m.from}&gt;</span>
        <span className={decrypting ? "dim" : undefined}>{shown(m)}</span>
      </div>
      {decrypting && (
        <div className="log-row log-progress">
          <span className="log-indent" />
          <Progress m={m} />
        </div>
      )}
    </div>
  );
}

function Bubble({ m, mine }: { m: Message; mine: boolean }) {
  const decrypting = m.progress < 1;
  return (
    <div className={`bubble-row ${mine ? "bubble-mine" : ""}`}>
      <div className={`bubble ${decrypting ? "dim" : ""}`}>{shown(m)}</div>
      <div className="bubble-meta">
        {decrypting ? <Progress m={m} width={10} /> : <span>{m.time}</span>}
        {m.delivery && <span>{DELIVERY[m.delivery]}</span>}
      </div>
    </div>
  );
}
