export const PIANO_KEY = "spy-terminal.piano.key";
export const PIANO_STARTED = "spy-terminal.piano.started";
export const RECEIVER_KEY = "spy-terminal.receiver.key";
export const RECEIVER_MARK = "spy-terminal.receiver.mark";

// localStorage が使えないブラウザでも、開いているあいだは覚えておく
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
    // memory にだけ残る
  }
}
