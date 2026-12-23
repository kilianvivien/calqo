/** Limits how many pixels are being decoded at once, so opening a board of
 * camera photos does not need memory for all of them together. */
export function createDecodeQueue(limit: () => number) {
  let running = 0;
  const waiting: { cost: number; start: () => void }[] = [];

  const next = () => {
    // One job always runs, even if it is larger than the limit.
    while (waiting.length && (!running || running + waiting[0].cost <= limit()))
      waiting.shift()!.start();
  };

  /** Rejects with an AbortError if the signal fires before the job starts. */
  return function enqueue<T>(
    cost: number,
    run: () => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job = {
        cost,
        start: () => {
          signal.removeEventListener('abort', cancel);
          running += cost;
          void run()
            .then(resolve, reject)
            .finally(() => {
              running -= cost;
              next();
            });
        },
      };
      const cancel = () => {
        waiting.splice(waiting.indexOf(job), 1);
        reject(new DOMException('Cancelled', 'AbortError'));
        next();
      };
      if (signal.aborted) {
        reject(new DOMException('Cancelled', 'AbortError'));
        return;
      }
      signal.addEventListener('abort', cancel, { once: true });
      waiting.push(job);
      next();
    });
  };
}
