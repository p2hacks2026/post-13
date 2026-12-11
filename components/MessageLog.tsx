import { garble, progressBlocks } from "@/lib/cipher";
import type { Message } from "@/lib/terminalState";

export default function MessageLog({ messages }: { messages: Message[] }) {
  return (
    <div className="log">
      <span className="dim">── TRANSMISSION LOG ──</span>
      {messages.length === 0 && <span className="dim">NO TRAFFIC. AWAITING FIRST TRANSMISSION.</span>}
      {messages.map((m) => {
        const decrypting = m.progress < 1;
        const revealed = Math.floor(m.progress * m.text.length);
        const bar = progressBlocks(m.progress);
        return (
          <div key={m.id} className="log-entry">
            <div className="log-row">
              <span className="dim">{m.time}</span>
              <span>{m.from}&gt;</span>
              <span className={decrypting ? "dim" : undefined}>
                {decrypting ? garble(m.text, revealed) : m.text}
              </span>
            </div>
            {decrypting && (
              <div className="log-row log-progress">
                <span className="log-indent" />
                <span>DECRYPTING</span>
                <span>
                  {bar.done}
                  <span className="bar-rest">{bar.rest}</span>
                </span>
                <span>{Math.floor(m.progress * 100)}%</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
