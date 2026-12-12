// 打鍵ごとにタイマーを作ると、ほぼ同時のものが前後することがある。
// 1 本の列に並べて、必ず先頭から出す。

export class Playback {
  private queue: { due: number; run: () => void }[] = [];
  private lastDue = -Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private clock: () => number = () => performance.now()) {}

  add(due: number, run: () => void) {
    this.lastDue = Math.max(this.lastDue, due);
    this.queue.push({ due: this.lastDue, run });
    if (this.queue.length === 1) this.wait();
  }

  clear() {
    clearTimeout(this.timer);
    this.queue = [];
  }

  private wait() {
    clearTimeout(this.timer);
    const head = this.queue[0];
    if (head) this.timer = setTimeout(() => this.pump(), Math.max(0, Math.ceil(head.due - this.clock())));
  }

  private pump() {
    while (this.queue.length && this.queue[0].due <= this.clock()) this.queue.shift()!.run();
    this.wait();
  }
}
