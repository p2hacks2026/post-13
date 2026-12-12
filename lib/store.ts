// この端末に覚えておくもの。保存できないブラウザ(プライベートウィンドウなど)では、開いているあいだだけ覚える

const memory = new Map<string, string>();

export function load(name: string): string | null {
  try {
    return localStorage.getItem(name) ?? memory.get(name) ?? null;
  } catch {
    return memory.get(name) ?? null;
  }
}

export function save(name: string, value: string) {
  memory.set(name, value);
  try {
    localStorage.setItem(name, value);
  } catch {
    // 保存できなくても、このページを開いているあいだは使える
  }
}

/** ピアノ側: 受信者からもらった鍵と、最後に放送を始めた時刻 */
export const PIANO_KEY = "spy-terminal.piano.key";
export const PIANO_STARTED = "spy-terminal.piano.started";
/** 受信側: 自分の鍵と、どこまで聴いたか */
export const RECEIVER_KEY = "spy-terminal.receiver.key";
export const RECEIVER_MARK = "spy-terminal.receiver.mark";
