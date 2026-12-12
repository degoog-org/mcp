import { z } from "zod";
import type { ApiCatalogue, ApiOperation, ApiSchema } from "../degoog/api-docs.ts";
import { toZod } from "../degoog/schema-zod.ts";
import { DegoogRoute } from "../degoog/types.ts";
import { errorResult, fromError, ToolErrorKind } from "../output/errors.ts";
import { toolResult, type ToolResult } from "../output/structured.ts";
import { logger } from "../utils/logger.ts";
import type { ToolContext } from "./context.ts";

const LOG_NS = "tool-api";
const API_RESULT_MAX_CHARS = 20_000;
const READABLE_RESPONSES: ReadonlySet<string> = new Set(["json", "text"]);
const CALLABLE_METHODS: ReadonlySet<string> = new Set(["GET", "POST"]);
const COVERED_PATHS: ReadonlySet<string> = new Set(Object.values(DegoogRoute));
const PATH_PARAM_RE = /:(\w+)/g;
const DOT_SEGMENTS: ReadonlySet<string> = new Set([".", ".."]);

type Values = Record<string, unknown>;

export const callableOperations = (docs: ApiCatalogue | null): ApiOperation[] =>
  (docs?.operations ?? []).filter(
    (op) =>
      READABLE_RESPONSES.has(op.response ?? "") &&
      CALLABLE_METHODS.has(op.method) &&
      !op.destructive &&
      !COVERED_PATHS.has(op.path),
  );

const INPUT_PARTS = ["params", "query", "body"] as const;

const fieldsOf = (op: ApiOperation): string => {
  const parts = INPUT_PARTS.flatMap((part) => {
    const names = Object.keys(op[part]?.properties ?? {});
    if (!names.length) return [];
    const required = new Set(op[part]?.required ?? []);
    return [`${part}: ${names.map((name) => (required.has(name) ? `${name}*` : name)).join(", ")}`];
  });
  return parts.length ? ` (${parts.join("; ")})` : "";
};

export const apiDescription = (operations: ApiOperation[]): string =>
  [
    "Call a Degoog API operation that the other tools do not cover, such as plugin panels, engine lists or plugin routes. Only operations Degoog publishes for this API key are accepted.",
    operations.length
      ? `Operations, with their fields, * marks required:\n${operations.map((op) => `- ${op.id}: ${op.summary ?? `${op.method} ${op.path}`}${fieldsOf(op)}`).join("\n")}`
      : "Degoog published no extra operations, so there is nothing to call.",
  ].join("\n");

export const apiShape = {
  operation: z.string().min(1).describe("Operation id from this tool's description or from discover."),
  params: z.record(z.string(), z.string()).optional().describe("Path parameters, by name."),
  query: z.record(z.string(), z.unknown()).optional().describe("Query string fields."),
  body: z.record(z.string(), z.unknown()).optional().describe("JSON body fields, for POST operations."),
};

export type ApiArgs = z.infer<z.ZodObject<typeof apiShape>>;

type Checked = { values: Values } | { problem: string };

const checked = (schema: ApiSchema | undefined, values: Values | undefined, part: string): Checked => {
  if (!schema) {
    return values && Object.keys(values).length
      ? { problem: `${part} is not accepted by this operation` }
      : { values: {} };
  }
  const parsed = toZod(schema).safeParse(values ?? {});
  return parsed.success
    ? { values: parsed.data as Values }
    : { problem: `${part}: ${z.prettifyError(parsed.error)}` };
};

const problemOf = (result: Checked): string | null => ("problem" in result ? result.problem : null);

const valuesOf = (result: Checked): Values => ("values" in result ? result.values : {});

const fillPath = (path: string, params: Record<string, string>): string | null => {
  let unsafe = false;
  const filled = path.replace(PATH_PARAM_RE, (_match, name: string) => {
    const value = params[name] ?? "";
    if (!value || DOT_SEGMENTS.has(value)) unsafe = true;
    return encodeURIComponent(value);
  });
  return unsafe ? null : filled;
};

const asQuery = (values: Values | undefined): Record<string, string | number | boolean> =>
  Object.fromEntries(
    Object.entries(values ?? {}).map(([key, value]) => [
      key,
      typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? value
        : JSON.stringify(value),
    ]),
  );

const readable = (raw: string, json: boolean): string => {
  if (!json) return raw;
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
};

export const runApiTool = async (
  ctx: ToolContext,
  operations: ApiOperation[],
  args: ApiArgs,
  signal?: AbortSignal,
): Promise<ToolResult> => {
  const op = operations.find((candidate) => candidate.id === args.operation);
  if (!op) {
    return errorResult(
      ToolErrorKind.Input,
      `unknown operation "${args.operation}"`,
      "Pick an id from this tool's description or from discover.",
    );
  }

  const params = checked(op.params, args.params, "params");
  const query = checked(op.query, args.query, "query");
  const body = checked(op.body, args.body, "body");
  const invalid = [params, query, body].map(problemOf).filter((problem): problem is string => problem !== null);
  if (invalid.length) return errorResult(ToolErrorKind.Input, invalid.join("\n"));

  const path = fillPath(op.path, valuesOf(params) as Record<string, string>);
  if (!path) return errorResult(ToolErrorKind.Input, "every path parameter needs a plain value");

  try {
    const response = await ctx.client.text({
      path,
      method: op.method === "POST" ? "POST" : "GET",
      query: asQuery(valuesOf(query)),
      body: op.method === "POST" ? valuesOf(body) : undefined,
      signal,
    });
    const text = readable(response.text, op.response === "json");
    const truncated = text.length > API_RESULT_MAX_CHARS;
    const shown = truncated ? text.slice(0, API_RESULT_MAX_CHARS) : text;

    logger.debug(LOG_NS, `operation=${op.id} status=${response.status} chars=${response.text.length}`);

    if (!response.ok) {
      return errorResult(
        response.status === 401 || response.status === 403 ? ToolErrorKind.Auth : ToolErrorKind.Upstream,
        `Degoog ${op.id} failed (HTTP ${response.status})`,
        shown,
      );
    }

    return toolResult(shown, {
      operation: op.id,
      status: response.status,
      truncated,
      chars: response.text.length,
    });
  } catch (err) {
    logger.warn(LOG_NS, `operation ${op.id} failed`, err);
    return fromError(err);
  }
};
