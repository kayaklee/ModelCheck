export const DEFAULT_PROTOCOL_MODEL_CONCURRENCY = 3;
export const DEFAULT_AUDIT_MODEL_CONCURRENCY = 2;
export const MAX_MODEL_CONCURRENCY = 8;
export const MODEL_CONCURRENCY_ERROR = `modelConcurrency must be an integer from 1 to ${MAX_MODEL_CONCURRENCY}.`;

export function isValidModelConcurrency(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_MODEL_CONCURRENCY;
}

export function resolveModelConcurrency(
  { concurrency, modelConcurrency = concurrency }: { modelConcurrency?: number; concurrency?: number },
  fallback: number,
): number {
  if (modelConcurrency === undefined) return fallback;
  if (!isValidModelConcurrency(modelConcurrency)) throw new RangeError(MODEL_CONCURRENCY_ERROR);
  return modelConcurrency;
}

/** Start the next item as soon as a slot opens. Keep started results in input order. */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal | undefined,
  worker: (item: T, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Concurrency must be a positive integer.');
  const results: R[] = [];
  const failure = new AbortController();
  const active = signal ? AbortSignal.any([signal, failure.signal]) : failure.signal;
  let next = 0;

  async function run() {
    while (next < items.length && !active.aborted) {
      const index = next++;
      try {
        results[index] = await worker(items[index], active);
      } catch (error) {
        // Abort sibling requests and wait for them to settle before reporting a fatal error.
        failure.abort(error);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  failure.signal.throwIfAborted();
  return results;
}
