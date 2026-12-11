import { minimumDegoogVersion } from "../../package.json";
import { CacheNamespace, cacheKey } from "../cache/keys.ts";
import type { MemoryCache } from "../cache/memory.ts";
import { remember, REMOTE_MISS_TTL_MS, REMOTE_TTL_MS } from "../cache/remember.ts";
import { logger } from "../utils/logger.ts";
import { DegoogError, type DegoogClient } from "./client.ts";
import { DegoogRoute } from "./types.ts";

const LOG_NS = "degoog-version";
const CORE_PARTS = 3;

export const MINIMUM_DEGOOG_VERSION = minimumDegoogVersion;

export enum VersionState {
  Supported = "supported",
  TooOld = "too-old",
  Unknown = "unknown",
}

export interface DegoogVersion {
  version: string | null;
  minimum: string;
  state: VersionState;
}

const coreOf = (version: string): number[] =>
  (version.trim().replace(/^v/i, "").split("-")[0] ?? "")
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);

const sign = (n: number): number => (n > 0 ? 1 : n < 0 ? -1 : 0);

export const compareVersions = (a: string, b: string): number => {
  const left = coreOf(a);
  const right = coreOf(b);
  for (let i = 0; i < CORE_PARTS; i++) {
    const diff = sign((left[i] ?? 0) - (right[i] ?? 0));
    if (diff) return diff;
  }
  return 0;
};

const judged = (version: string | null, state?: VersionState): DegoogVersion => ({
  version,
  minimum: MINIMUM_DEGOOG_VERSION,
  state:
    state ??
    (version && compareVersions(version, MINIMUM_DEGOOG_VERSION) >= 0
      ? VersionState.Supported
      : VersionState.TooOld),
});

const fetchVersion = async (client: DegoogClient, signal?: AbortSignal): Promise<DegoogVersion> => {
  try {
    const body = await client.json<{ version?: unknown }>({ path: DegoogRoute.Version, signal });
    return typeof body?.version === "string"
      ? judged(body.version)
      : judged(null, VersionState.Unknown);
  } catch (err) {
    if (err instanceof DegoogError && err.status === 404) return judged(null, VersionState.TooOld);
    logger.warn(LOG_NS, "could not read the Degoog version", err);
    return judged(null, VersionState.Unknown);
  }
};

export const loadDegoogVersion = (
  client: DegoogClient,
  cache: MemoryCache,
  signal?: AbortSignal,
): Promise<DegoogVersion> =>
  remember(cache, cacheKey(CacheNamespace.DegoogVersion, { base: client.baseUrl }), async () => {
    const version = await fetchVersion(client, signal);
    return {
      value: version,
      ttlMs: version.state === VersionState.Unknown ? REMOTE_MISS_TTL_MS : REMOTE_TTL_MS,
    };
  });

export const versionNote = (degoog: DegoogVersion): string => {
  switch (degoog.state) {
    case VersionState.Supported:
      return `Degoog ${degoog.version} is supported, this MCP needs ${degoog.minimum} or newer.`;
    case VersionState.TooOld:
      return `Degoog ${degoog.version ?? "at this URL"} is older than ${degoog.minimum}, the oldest version this MCP supports. Tell the user to update Degoog, search filters and the api tool stay off until they do.`;
    default:
      return `Could not read the Degoog version. This MCP needs Degoog ${degoog.minimum} or newer.`;
  }
};
