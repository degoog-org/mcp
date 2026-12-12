import { logger } from "../utils/logger.ts";
import { TimeoutError } from "../utils/timeout.ts";
import { DegoogError, httpError, type DegoogClient, type RequestOptions } from "./client.ts";
import { searchBody, searchParams } from "./search.ts";
import {
  DegoogRoute,
  SearchCut,
  type DegoogResult,
  type DegoogSearchResponse,
  type DegoogTiming,
  type SearchQueryInput,
  type StreamEvent,
} from "./types.ts";

const LOG_NS = "degoog-stream";

export const parseSse = (chunk: string): StreamEvent[] => {
  const events: StreamEvent[] = [];

  for (const block of chunk.split("\n\n")) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    let name = "message";
    const dataLines: string[] = [];

    for (const line of trimmed.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }

    if (!dataLines.length) continue;
    try {
      events.push({ event: name, data: JSON.parse(dataLines.join("\n")) });
    } catch (err) {
      logger.debug(LOG_NS, `unparsable sse payload for event=${name}`, err);
    }
  }

  return events;
};

export const readEvents = async function* (
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => {
    reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  let buffer = "";
  let finished = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      const boundary = buffer.lastIndexOf("\n\n");
      if (boundary === -1) continue;

      const ready = buffer.slice(0, boundary + 2);
      buffer = buffer.slice(boundary + 2);
      for (const event of parseSse(ready)) yield event;
    }
    for (const event of parseSse(buffer)) yield event;
  } finally {
    signal?.removeEventListener("abort", cancel);
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};

enum StreamEventName {
  EnginePartial = "engine-partial",
  EngineResult = "engine-result",
  ResultsSettled = "results-settled",
  Done = "done",
}

interface EngineEventData {
  engine?: string;
  timing?: DegoogTiming;
  results?: DegoogResult[];
}

interface DoneData {
  totalTime?: number;
  engineTimings?: DegoogTiming[];
  relatedSearches?: string[];
  totalPages?: number;
}

const requestFor = (input: SearchQueryInput): Pick<RequestOptions, "method" | "query" | "body"> =>
  input.engines?.length
    ? { method: "POST", body: searchBody(input) }
    : { method: "GET", query: searchParams(input) };

export const streamSearch = async (
  client: DegoogClient,
  input: SearchQueryInput,
  signal?: AbortSignal,
): Promise<DegoogSearchResponse> => {
  const started = performance.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new TimeoutError(client.timeout)), client.timeout);
  const halt = signal ? AbortSignal.any([deadline.signal, signal]) : deadline.signal;

  let results: DegoogResult[] = [];
  const timings: DegoogTiming[] = [];
  const running = new Set<string>();
  let done: DoneData | null = null;
  let settled = false;

  try {
    const response = await client.raw({
      path: DegoogRoute.SearchStream,
      ...requestFor(input),
      accept: "text/event-stream",
      signal: halt,
    });
    if (!response.ok || !response.body) throw httpError(DegoogRoute.SearchStream, response.status);

    for await (const { event, data } of readEvents(response.body, halt)) {
      const payload = (data ?? {}) as EngineEventData;
      if (Array.isArray(payload.results)) results = payload.results;
      if (event === StreamEventName.EnginePartial && payload.engine) running.add(payload.engine);
      if (event === StreamEventName.EngineResult) {
        if (payload.engine) running.delete(payload.engine);
        if (payload.timing) timings.push(payload.timing);
      }
      if (event === StreamEventName.Done) done = data as DoneData;
      if (event === StreamEventName.ResultsSettled) settled = true;
      if (done || settled) break;
    }
  } catch (err) {
    if (signal?.aborted || !results.length) throw err;
    logger.warn(LOG_NS, "search stream broke off, keeping what arrived", err);
  } finally {
    clearTimeout(timer);
  }

  if (signal?.aborted) throw signal.reason;
  if (!done && !settled && !results.length) {
    throw deadline.signal.aborted
      ? deadline.signal.reason
      : new DegoogError(`Degoog ${DegoogRoute.SearchStream} ended without results`, 502);
  }

  logger.debug(
    LOG_NS,
    `stream ended by ${done ? "done" : settled ? "settle" : deadline.signal.aborted ? "deadline" : "interruption"} results=${results.length} running=${[...running].join(",")}`,
  );

  return {
    results,
    query: input.query,
    type: input.type ?? "web",
    totalTime: done?.totalTime ?? Math.round(performance.now() - started),
    engineTimings: done?.engineTimings ?? timings,
    relatedSearches: done?.relatedSearches ?? [],
    totalPages: done?.totalPages,
    ...(done
      ? {}
      : {
          partial: {
            reason: settled
              ? SearchCut.Settled
              : deadline.signal.aborted
                ? SearchCut.Deadline
                : SearchCut.Interrupted,
            stillRunning: [...running],
          },
        }),
  };
};
