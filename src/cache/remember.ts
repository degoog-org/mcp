import type { MemoryCache } from "./memory.ts";

export const REMOTE_TTL_MS = 300_000;
export const REMOTE_MISS_TTL_MS = 30_000;

export interface Remembered<T> {
  value: T;
  ttlMs: number;
}

const loading = new WeakMap<MemoryCache, Map<string, Promise<unknown>>>();

export const remember = async <T>(
  cache: MemoryCache,
  key: string,
  load: () => Promise<Remembered<T>>,
): Promise<T> => {
  const hit = cache.get<{ value: T }>(key);
  if (hit) return hit.value;

  const inFlight = loading.get(cache) ?? new Map<string, Promise<unknown>>();
  loading.set(cache, inFlight);
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;

  const started = load()
    .then(({ value, ttlMs }) => {
      cache.set(key, { value }, ttlMs);
      return value;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
};
