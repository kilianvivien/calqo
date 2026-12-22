/** Local timings for the stages of opening, saving and exporting a document.
 *
 * Only a fixed stage name and durations are kept, in memory, for this session.
 * Never add artwork, text, names, ids or file paths here. */
export type TimedStage =
  | 'decode'
  | 'convert'
  | 'validate'
  | 'persist'
  | 'render';

export interface StageTiming {
  count: number;
  totalMs: number;
  maxMs: number;
}

const timings = new Map<TimedStage, StageTiming>();

function record(stage: TimedStage, ms: number): void {
  const entry = timings.get(stage) ?? { count: 0, totalMs: 0, maxMs: 0 };
  entry.count += 1;
  entry.totalMs += ms;
  entry.maxMs = Math.max(entry.maxMs, ms);
  timings.set(stage, entry);
}

/** Time a synchronous step. Failed steps count too. */
export function timeStageSync<T>(stage: TimedStage, run: () => T): T {
  const start = performance.now();
  try {
    return run();
  } finally {
    record(stage, performance.now() - start);
  }
}

/** Time an asynchronous step. Concurrent steps overlap, so `totalMs` can be
 * longer than the time that passed. Returns the step's own promise, so timing
 * never changes when callers continue. */
export function timeStage<T>(
  stage: TimedStage,
  run: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  const done = () => record(stage, performance.now() - start);
  const task = run();
  void Promise.resolve(task).then(done, done);
  return task;
}

export function stageTimings(): Partial<Record<TimedStage, StageTiming>> {
  return Object.fromEntries(
    [...timings].map(([stage, entry]) => [stage, { ...entry }]),
  );
}

export function resetStageTimings(): void {
  timings.clear();
}
