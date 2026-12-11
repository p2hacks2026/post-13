import { pad3 } from "@/lib/cipher";

interface Props {
  tonePos: number;
  toneLen: number;
  error: string | null;
}

export default function Footer({ tonePos, toneLen, error }: Props) {
  return (
    <div className="footer dim">
      <span className="footer-keys">
        <span>F1 HELP</span>
        <span>F5 CIPHER</span>
        <span>F9 ABORT</span>
        <span>F10 SEND</span>
      </span>
      <span>{error ? "TONE OFFLINE" : `TONE ${pad3(tonePos)}/${pad3(toneLen)}`}</span>
    </div>
  );
}
