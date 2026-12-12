/** 裏に回った画面ではタイマーが間引かれるので、Worker の中で刻む */
export function every(ms: number, fn: () => void): () => void {
  try {
    const source = new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: "text/javascript" });
    const url = URL.createObjectURL(source);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = fn;
    return () => worker.terminate();
  } catch {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }
}
