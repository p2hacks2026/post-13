import { PIANO_KEYS, WHITE_KEY_COUNT } from "@/lib/keymap";

const WHITE_W = 100 / WHITE_KEY_COUNT;

/** 61 鍵の鍵盤。押した鍵(lit)を光らせる */
export default function PianoBar({ lit }: { lit: number | null }) {
  return (
    <div className="piano">
      {PIANO_KEYS.filter((k) => !k.black).map((k) => (
        <div key={k.midi} className={`white ${k.midi === lit ? "lit" : ""}`}>
          {k.label}
        </div>
      ))}
      {PIANO_KEYS.filter((k) => k.black).map((k) => (
        <div
          key={k.midi}
          className={`black ${k.midi === lit ? "lit" : ""}`}
          style={{ left: `${k.whiteIndex * WHITE_W - 0.75}%` }}
        >
          {k.label}
        </div>
      ))}
    </div>
  );
}
