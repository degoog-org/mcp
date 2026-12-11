import type { MemoryCache } from "./memory.ts";

export const REMOTE_TTL_MS = 300_000;
export const REMOTE_MISS_TTL_MS = 30_000;

export interface Remembered<T> {
  value: T;
  ttlMs: number;
}

export const remember = async <T>(
  cache: MemoryCache,
  key: string,
  load: () => Promise<Remembered<T>>,
): Promise<T> => {
  const hit = cache.get<{ value: T }>(key);
  if (hit) return hit.value;

  const { value, ttlMs } = await load();
  cache.set(key, { value }, ttlMs);
  return value;
};
