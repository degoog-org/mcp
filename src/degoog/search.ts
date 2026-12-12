import type { DegoogClient } from "./client.ts";
import {
  DegoogRoute,
  type DegoogSearchResponse,
  type SearchQueryInput,
} from "./types.ts";

export const searchParams = (
  input: SearchQueryInput,
): Record<string, string | number | boolean | undefined> => ({
  q: input.query,
  type: input.type,
  page: input.page,
  ...input.filters,
});

export const searchBody = (input: SearchQueryInput): Record<string, unknown> => {
  const body: Record<string, unknown> = {
    query: input.query,
    type: input.type,
    page: input.page,
    ...input.filters,
  };
  if (input.engines?.length) body.engines = input.engines;
  for (const key of Object.keys(body)) {
    if (body[key] === undefined) delete body[key];
  }
  return body;
};

export const tabSearch = async (
  client: DegoogClient,
  tab: string,
  input: SearchQueryInput,
  signal?: AbortSignal,
): Promise<DegoogSearchResponse> =>
  client.json<DegoogSearchResponse>({
    path: DegoogRoute.TabSearch,
    query: { tab, q: input.query, page: input.page ?? 1, ...input.filters },
    signal,
  });
