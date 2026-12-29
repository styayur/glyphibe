// SPDX-License-Identifier: MPL-2.0
// Only immutable metadata in flight is shared. No headers or bodies survive settlement.
export class SharedReads<T> {
  private pending = new Map<string, { controller: AbortController; task: Promise<T>; readers: number }>();

  read(key: string, signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const current = this.pending.get(key);
    const controller = current?.controller ?? new AbortController();
    const flight = current ?? { controller, readers: 0, task: start(controller.signal) };
    this.pending.set(key, flight);
    flight.readers++;
    return new Promise<T>((resolve, reject) => {
      let detached = false;
      const leave = () => {
        if (detached) return;
        detached = true;
        signal?.removeEventListener("abort", cancel);
        if (--flight.readers === 0) {
          if (this.pending.get(key) === flight) this.pending.delete(key);
          controller.abort();
        }
      };
      const cancel = () => { leave(); reject(signal?.reason); };
      signal?.addEventListener("abort", cancel, { once: true });
      flight.task.then(value => { leave(); resolve(value); }, error => { leave(); reject(error); });
    });
  }
}

export function retryDelay(headers: Headers, now = Date.now()): number {
  const seconds = Number(headers.get("retry-after"));
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
  return Number.isFinite(reset) && reset > now ? reset - now : 0;
}
