// 落とした MIDI ファイルを、ブラウザの中(IndexedDB)に保存する。サーバーには送らない。
// 保存先はこの端末のブラウザだけ。サイトデータを消す・別のブラウザ・シークレットウィンドウでは残らない。

/** 同梱の曲(public/songs)を表す id */
export const BUILTIN_ID = "builtin";

export interface SavedSong {
  id: number;
  name: string;
  size: number;
  addedAt: number;
}

interface SongRecord extends SavedSong {
  data: ArrayBuffer;
}

const DB_NAME = "svyaz7";
const STORE = "songs";
const LAST_KEY = "svyaz7.song";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("このブラウザでは曲を保存できません"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("曲の保存先を開けませんでした"));
  });
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("曲の保存先でエラーが起きました"));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await openDb();
  try {
    return await fn(db.transaction(STORE, mode).objectStore(STORE));
  } finally {
    db.close();
  }
}

/** 保存した曲の一覧(古い順) */
export function listSaved(): Promise<SavedSong[]> {
  return withStore("readonly", async (store) => {
    const all = await wrap<SongRecord[]>(store.getAll());
    return all
      .map(({ id, name, size, addedAt }) => ({ id, name, size, addedAt }))
      .sort((a, b) => a.addedAt - b.addedAt);
  });
}

/** 曲を保存して、その id を返す。同じ名前の曲があれば、中身を置き換える */
export function saveSong(name: string, data: ArrayBuffer): Promise<number> {
  return withStore("readwrite", async (store) => {
    const all = await wrap<SongRecord[]>(store.getAll());
    const same = all.find((r) => r.name === name);
    const rec = { ...(same ? { id: same.id } : {}), name, size: data.byteLength, addedAt: Date.now(), data };
    return Number(await wrap(store.put(rec)));
  });
}

export function readSong(id: number): Promise<ArrayBuffer | undefined> {
  return withStore("readonly", async (store) => {
    const rec = await wrap<SongRecord | undefined>(store.get(id));
    return rec?.data;
  });
}

export function removeSong(id: number): Promise<void> {
  return withStore("readwrite", async (store) => {
    await wrap(store.delete(id));
  });
}

/** 最後に選んだ曲の id(BUILTIN_ID か、保存した曲の id)。次に開いたときも同じ曲にする */
export function getLast(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

export function setLast(id: string) {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    // 保存できなくても、曲の切り替えそのものは動く
  }
}

export function isMidiFile(f: File): boolean {
  return /\.midi?$/i.test(f.name) || f.type === "audio/midi" || f.type === "audio/mid";
}
