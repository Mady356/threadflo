/** Bound independent I/O without serializing every page of a large snapshot. */
export async function mapConcurrent<T, R>(values: T[], concurrency: number, work: (value: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(values.length); let next = 0;
  await Promise.all(Array.from({length: Math.min(values.length, Math.max(1, Math.floor(concurrency)))}, async () => {
    while (next < values.length) { const index = next++; results[index] = await work(values[index], index); }
  }));
  return results;
}

/** Bounded process-local cache. Callers must supply a verified tenant scope. */
export class ResultCache<T> {
  private values = new Map<string, {expires: number; value: T}>();
  private pending = new Map<string, Promise<T>>();
  constructor(private maxEntries = 40, private ttlMs = 600_000) {}
  async get(key: string, work: () => Promise<T>, cacheable: (value: T) => boolean): Promise<T> {
    const now = Date.now();
    for (const [id, entry] of Array.from(this.values.entries())) if (entry.expires <= now) this.values.delete(id);
    const cached = this.values.get(key);
    if (cached) return cached.value;
    const existing = this.pending.get(key); if (existing) return existing;
    // Do not retain an unbounded number of unique, in-flight requests.
    if (this.pending.size >= this.maxEntries) return work();
    const promise = work().then(value => {
      if (cacheable(value)) {
        this.values.set(key, {value, expires: Date.now() + this.ttlMs});
        while (this.values.size > this.maxEntries) this.values.delete(this.values.keys().next().value!);
      }
      return value;
    }).finally(() => {this.pending.delete(key);});
    this.pending.set(key, promise); return promise;
  }
}
