import { CacheNamespace, cacheKey } from "../cache/keys.ts";
import type { MemoryCache } from "../cache/memory.ts";
import { remember, REMOTE_MISS_TTL_MS, REMOTE_TTL_MS } from "../cache/remember.ts";
import { logger } from "../utils/logger.ts";
import type { DegoogClient } from "./client.ts";
import { DegoogRoute } from "./types.ts";

const LOG_NS = "degoog-api-docs";

export interface ApiSchema {
  type?: string;
  description?: string;
  enum?: readonly unknown[];
  default?: unknown;
  format?: string;
  minimum?: number;
  maximum?: number;
  properties?: Readonly<Record<string, ApiSchema>>;
  required?: readonly string[];
  items?: ApiSchema;
}

export interface ApiOperation {
  id: string;
  method: string;
  path: string;
  summary?: string;
  description?: string;
  params?: ApiSchema;
  query?: ApiSchema;
  body?: ApiSchema;
  response?: string;
  destructive?: boolean;
}

export interface ApiCatalogue {
  version: string;
  operations: ApiOperation[];
}

const isCatalogue = (value: unknown): value is ApiCatalogue =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ApiCatalogue).version === "string" &&
  Array.isArray((value as ApiCatalogue).operations);

const fetchDocs = async (
  client: DegoogClient,
  signal?: AbortSignal,
): Promise<ApiCatalogue | null> => {
  try {
    const docs = await client.json<unknown>({ path: DegoogRoute.Docs, signal });
    if (isCatalogue(docs)) return docs;
    logger.warn(LOG_NS, "Degoog answered /api/docs with something that is not a catalogue");
  } catch (err) {
    logger.warn(LOG_NS, "Degoog API docs unavailable", err);
  }
  return null;
};

export const loadApiDocs = (
  client: DegoogClient,
  cache: MemoryCache,
  signal?: AbortSignal,
): Promise<ApiCatalogue | null> =>
  remember(cache, cacheKey(CacheNamespace.ApiDocs, { base: client.baseUrl }), async () => {
    const docs = await fetchDocs(client, signal);
    return { value: docs, ttlMs: docs ? REMOTE_TTL_MS : REMOTE_MISS_TTL_MS };
  });

export const findOperation = (
  docs: ApiCatalogue | null,
  method: string,
  path: string,
): ApiOperation | undefined =>
  docs?.operations.find((op) => op.method === method && op.path === path);

export interface DocsSummary {
  operations: number;
}

export const docsSummary = (docs: ApiCatalogue | null): DocsSummary | null =>
  docs ? { operations: docs.operations.length } : null;
