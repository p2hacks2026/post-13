import { HEADER_TITLE } from "@/lib/config";

interface Props {
  started: boolean;
  lines: string[];
  error: string | null;
}

export default function BootScreen({ started, lines, error }: Props) {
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
      {!started && <div className="boot-press blink">PRESS ANY KEY TO ESTABLISH SECURE LINE</div>}
    </div>
  );
}
