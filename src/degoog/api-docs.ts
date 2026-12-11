import { z } from "zod";
import { CacheNamespace, cacheKey } from "../cache/keys.ts";
import type { MemoryCache } from "../cache/memory.ts";
import { remember, REMOTE_MISS_TTL_MS, REMOTE_TTL_MS } from "../cache/remember.ts";
import { logger } from "../utils/logger.ts";
import type { DegoogClient } from "./client.ts";
import { DegoogRoute } from "./types.ts";

const LOG_NS = "degoog-api-docs";

const apiSchema = z.object({
  type: z.string().optional(),
  description: z.string().optional(),
  enum: z.array(z.unknown()).optional(),
  default: z.unknown().optional(),
  format: z.string().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  get properties() {
    return z.record(z.string(), apiSchema).optional();
  },
  required: z.array(z.string()).optional(),
  get items() {
    return apiSchema.optional();
  },
});

const apiOperation = z.object({
  id: z.string(),
  method: z.string(),
  path: z.string(),
  summary: z.string().optional(),
  description: z.string().optional(),
  params: apiSchema.optional(),
  query: apiSchema.optional(),
  body: apiSchema.optional(),
  response: z.string().optional(),
  destructive: z.boolean().optional(),
});

const catalogueShell = z.object({
  version: z.string(),
  operations: z.array(z.unknown()),
});

export type ApiSchema = z.infer<typeof apiSchema>;
export type ApiOperation = z.infer<typeof apiOperation>;

export interface ApiCatalogue {
  version: string;
  operations: ApiOperation[];
}

const parseCatalogue = (value: unknown): ApiCatalogue | null => {
  const shell = catalogueShell.safeParse(value);
  if (!shell.success) return null;

  const operations = shell.data.operations.flatMap((entry) => {
    const op = apiOperation.safeParse(entry);
    return op.success ? [op.data] : [];
  });
  const dropped = shell.data.operations.length - operations.length;
  if (dropped) logger.warn(LOG_NS, `skipped ${dropped} malformed operations from /api/docs`);

  return { version: shell.data.version, operations };
};

const fetchDocs = async (
  client: DegoogClient,
  signal?: AbortSignal,
): Promise<ApiCatalogue | null> => {
  try {
    const docs = parseCatalogue(await client.json<unknown>({ path: DegoogRoute.Docs, signal }));
    if (docs) return docs;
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
