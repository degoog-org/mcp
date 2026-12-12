import { findOperation, type ApiCatalogue } from "./api-docs.ts";
import { objectShape, type ZodShape } from "./schema-zod.ts";
import { DegoogRoute, type SearchFilters } from "./types.ts";

const SEARCH_FIELDS_SET_BY_MCP: ReadonlySet<string> = new Set(["q", "type", "page", "format"]);

const isFilterValue = (value: unknown): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

export const filterShape = (docs: ApiCatalogue | null): ZodShape =>
  objectShape(findOperation(docs, "GET", DegoogRoute.SearchStream)?.query, SEARCH_FIELDS_SET_BY_MCP);

export const filtersFrom = (
  args: Record<string, unknown>,
  ownFields: Readonly<Record<string, unknown>>,
): SearchFilters =>
  Object.fromEntries(
    Object.entries(args).filter(
      (entry): entry is [string, string | number | boolean] =>
        !(entry[0] in ownFields) && isFilterValue(entry[1]),
    ),
  );
