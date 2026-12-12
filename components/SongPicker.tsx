import type { SongEntry, SongNotice } from "@/lib/useSongLibrary";

interface Props {
  open: boolean;
  entries: SongEntry[];
  cursor: number;
  currentId: string;
  notice: SongNotice | null;
}

/** 曲の一覧(Tab で開く)と、曲を切り替えたときの一言。Stage の中に置く */
export default function SongPicker({ open, entries, cursor, currentId, notice }: Props) {
  return (
    <>
      {open && (
        <div className="picker">
          <div className="picker-title">SELECT TRANSMISSION</div>
          <div className="picker-list">
            {entries.map((s, i) => (
              <div key={s.id} className={`picker-row ${i === cursor ? "sel" : ""}`}>
                <span>{i === cursor ? "▶" : " "}</span>
                <span className="picker-name">{s.name}</span>
                {s.id === currentId && <span>ON AIR</span>}
              </div>
            ))}
          </div>
          <div className="picker-foot dim">DROP A .MID FILE ON THE SCREEN TO ADD</div>
          <div className="picker-foot dim">TAB CLOSE   ↑↓ SELECT   ENT PLAY   DEL REMOVE</div>
        </div>
      )}
      {notice && <div className={`song-notice ${notice.error ? "err" : ""}`}>{notice.text}</div>}
    </>
  );
}
