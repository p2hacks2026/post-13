import { pad3 } from "@/lib/cipher";

interface Props {
  tonePos: number;
  toneLen: number;
  error: string | null;
  /** 相手との回線の状態。1 台で動かすときは null */
  link: string | null;
}

export default function Footer({ tonePos, toneLen, error, link }: Props) {
  return (
    <div className="footer dim">
      <span className="footer-keys">
        <span>F1 HELP</span>
        <span>TAB SONGS</span>
        <span>F5 CIPHER</span>
        <span>F9 ABORT</span>
        <span>F10 SEND</span>
      </span>
      {link && <span>{link}</span>}
      <span>{error ? "TONE OFFLINE" : `TONE ${pad3(tonePos)}/${pad3(toneLen)}`}</span>
    </div>
  );
}
