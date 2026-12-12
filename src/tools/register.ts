import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { loadApiDocs, type ApiCatalogue } from "../degoog/api-docs.ts";
import { filterShape } from "../degoog/search-filters.ts";
import type { ToolResult } from "../output/structured.ts";
import { apiDescription, apiShape, callableOperations, runApiTool, type ApiArgs } from "./api.ts";
import { runBundleTool, bundleShape, type BundleArgs } from "./bundle-search.ts";
import { runCommandTool, commandShape, type CommandArgs } from "./command.ts";
import { ToolName, type ToolContext } from "./context.ts";
import {
  runDeepTool,
  deepShape,
  DEEP_SEARCH_DESCRIPTION,
  type DeepArgs,
} from "./deep-search.ts";
import { runDiscoverTool } from "./discover.ts";
import { runHealthTool } from "./health.ts";
import { runRetryTool, retryShape, type RetryArgs } from "./retry-engine.ts";
import { runScrapeTool, scrapeAbout, scrapeShape, type ScrapeArgs } from "./scrape.ts";
import { runSearchTool, searchShape, type SearchArgs } from "./search.ts";

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

const asCallResult = (result: ToolResult): CallToolResult =>
  result as unknown as CallToolResult;

export interface RegisterOptions {
  ctx: ToolContext;
  authRequired: boolean;
  docs: ApiCatalogue | null;
}

export const registerTools = (
  server: McpServer,
  options: RegisterOptions,
): void => {
  const { ctx } = options;
  const filters = filterShape(options.docs);
  const operations = callableOperations(options.docs);

  server.registerTool(
    ToolName.Search,
    {
      title: "Degoog search",
      description:
        "Run a Degoog search and get compact ranked results with stable [S1] source ids and scrape recommendations.",
      inputSchema: searchShape(filters),
      annotations: READ_ONLY,
    },
    async (args, extra) =>
      asCallResult(await runSearchTool(ctx, args as SearchArgs, extra.signal)),
  );

  server.registerTool(
    ToolName.Scrape,
    {
      title: "Scrape URLs",
      description: scrapeAbout(ctx.config.scrape),
      inputSchema: scrapeShape,
      annotations: READ_ONLY,
    },
    async (args, extra) =>
      asCallResult(await runScrapeTool(ctx, args as ScrapeArgs, extra.signal)),
  );

  server.registerTool(
    ToolName.BundleSearch,
    {
      title: "Bundle search",
      description:
        "Search, read sources in Degoog order, and return one compact evidence pack. Simplest single call for small models. Does not write the answer.",
      inputSchema: bundleShape(filters),
      annotations: READ_ONLY,
    },
    async (args, extra) =>
      asCallResult(await runBundleTool(ctx, args as BundleArgs, extra.signal)),
  );

  if (ctx.config.deepSearch.enabled) {
    server.registerTool(
      ToolName.DeepSearch,
      {
        title: "Deep search",
        description: DEEP_SEARCH_DESCRIPTION,
        inputSchema: deepShape(filters),
        annotations: READ_ONLY,
      },
      async (args, extra) =>
        asCallResult(await runDeepTool(ctx, args as DeepArgs, extra.signal)),
    );
  }

  server.registerTool(
    ToolName.Discover,
    {
      title: "Discover capabilities",
      description:
        "List Degoog search types, engine ids, commands, suggestion availability, tool caps, and whether deep search is enabled.",
      annotations: READ_ONLY,
    },
    async (extra) => asCallResult(await runDiscoverTool(ctx, extra.signal)),
  );

  server.registerTool(
    ToolName.RetryEngine,
    {
      title: "Retry one engine",
      description:
        "Re-run a single Degoog engine for a query instead of repeating the whole search.",
      inputSchema: retryShape(filters),
      annotations: READ_ONLY,
    },
    async (args, extra) =>
      asCallResult(await runRetryTool(ctx, args as RetryArgs, extra.signal)),
  );

  server.registerTool(
    ToolName.Command,
    {
      title: "Run bang command",
      description:
        "Run a bang command installed on this Degoog instance and return its rendered output as text. Call discover first for the list of enabled commands, disabled ones return an error.",
      inputSchema: commandShape,
      annotations: READ_ONLY,
    },
    async (args, extra) =>
      asCallResult(await runCommandTool(ctx, args as CommandArgs, extra.signal)),
  );

  server.registerTool(
    ToolName.Health,
    {
      title: "Sidecar health",
      description:
        "Report MCP health, Degoog reachability, auth status, enabled tools, and configured caps.",
      annotations: READ_ONLY,
    },
    async () => asCallResult(await runHealthTool(ctx, options.authRequired)),
  );

  let advertised = apiDescription(operations);
  const apiTool = server.registerTool(
    ToolName.Api,
    {
      title: "Degoog API",
      description: advertised,
      inputSchema: apiShape,
      annotations: READ_ONLY,
    },
    async (args, extra) => {
      const current = callableOperations(await loadApiDocs(ctx.client, ctx.cache, extra.signal));
      const description = apiDescription(current);
      if (description !== advertised) {
        advertised = description;
        apiTool.update({ description });
      }
      return asCallResult(await runApiTool(ctx, current, args as ApiArgs, extra.signal));
    },
  );
};
