import type { McpConfig, ServerConfig } from "../config/schema.ts";
import type { ToolContext } from "../tools/context.ts";
import { logger } from "../utils/logger.ts";
import { createGuard, deniedResponse, type Guard } from "./auth.ts";
import { createEndpoint, SERVER_NAME, SERVER_VERSION, type McpEndpoint } from "./mcp.ts";

const LOG_NS = "http";
const ANY_ORIGIN = "*";
const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
};

export enum HttpPath {
  Mcp = "/mcp",
  Health = "/health",
  Healthz = "/healthz",
  Ready = "/ready",
  Readyz = "/readyz",
}

export interface Sidecar {
  fetch: (request: Request) => Promise<Response>;
  guard: Guard;
  endpoint: McpEndpoint;
  close: () => Promise<void>;
}

const healthBody = (ctx: ToolContext): Record<string, unknown> => ({
  ok: true,
  name: SERVER_NAME,
  version: SERVER_VERSION,
  uptimeSec: Math.round((Date.now() - ctx.startedAt) / 1000),
});

const corsOrigin = (server: ServerConfig, guard: Guard): string | null => {
  const { enabled, allowOrigin } = server.cors;
  if (!enabled || !allowOrigin) return null;
  if (allowOrigin === ANY_ORIGIN && !guard.required) {
    logger.warn(LOG_NS, `cors stays off, allowOrigin "*" needs ${server.authTokenEnv} set`);
    return null;
  }
  return allowOrigin;
};

const withHeaders = (response: Response, headers: Record<string, string>): Response => {
  const wrapped = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  for (const [name, value] of Object.entries(headers)) wrapped.headers.set(name, value);
  return wrapped;
};

export const createSidecar = async (ctx: ToolContext): Promise<Sidecar> => {
  const guard = createGuard(ctx.config.server);
  const endpoint = await createEndpoint(ctx, guard.required);

  const fetchRequest = async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";

    if (path === HttpPath.Health || path === HttpPath.Healthz) {
      return Response.json(healthBody(ctx));
    }
    if (path === HttpPath.Ready || path === HttpPath.Readyz) {
      return Response.json({ ok: true });
    }
    if (path !== HttpPath.Mcp) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    if (!guard.allows(request)) {
      logger.warn(LOG_NS, "rejected /mcp request without a valid bearer token");
      return deniedResponse();
    }

    return endpoint.handle(request);
  };

  const origin = corsOrigin(ctx.config.server, guard);
  const cors = origin ? { ...CORS_HEADERS, "Access-Control-Allow-Origin": origin } : null;
  const fetchWithCors = async (request: Request): Promise<Response> => {
    if (!cors) return fetchRequest(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    return withHeaders(await fetchRequest(request), cors);
  };

  return {
    fetch: fetchWithCors,
    guard,
    endpoint,
    close: () => endpoint.close(),
  };
};

export interface RunningServer {
  port: number;
  stop: () => Promise<void>;
}

export const BUN_MAX_IDLE_SECONDS = 255;

export const idleSeconds = (idleTimeout: number): number =>
  Math.min(BUN_MAX_IDLE_SECONDS, Math.max(1, Math.ceil(idleTimeout / 1000)));

export const startServer = async (
  sidecar: Sidecar,
  config: McpConfig,
): Promise<RunningServer> => {
  const server = Bun.serve({
    port: config.server.port,
    hostname: config.server.host || undefined,
    idleTimeout: idleSeconds(config.server.idleTimeout),
    fetch: sidecar.fetch,
  });

  logger.info(
    LOG_NS,
    `listening on ${config.server.host || "0.0.0.0"}:${server.port}${HttpPath.Mcp}`,
  );

  return {
    port: server.port ?? config.server.port,
    stop: async () => {
      await server.stop(true);
      await sidecar.close();
    },
  };
};
