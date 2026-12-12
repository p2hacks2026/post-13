import { HEADER_TITLE } from "@/lib/config";

interface Props {
  started: boolean;
  /** URL の間違いなどで始められない */
  blocked: boolean;
  lines: string[];
  error: string | null;
  /** 画面の下に小さく出す、PC のキーの案内 */
  hint: string;
}

export default function BootScreen({ started, blocked, lines, error, hint }: Props) {
  return (
    <div className="boot">
      <div className="boot-title">{HEADER_TITLE}</div>
      <div className="boot-sub">PIANO CIPHER TERMINAL  //  61-KEY INPUT</div>
      <div className="boot-lines">
        {lines.map((l) => (
          <div key={l}>&gt; {l}</div>
        ))}
        {error && <div className="boot-error">! {error}</div>}
      </div>
      {!started && (
        <div className="boot-bottom">
          {!blocked && <div className="boot-press blink">PRESS ANY KEY TO ESTABLISH SECURE LINE</div>}
          <div className="dim">{hint}</div>
        </div>
      )}
    </div>
  );
}
