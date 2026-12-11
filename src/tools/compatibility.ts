import { docsSummary, loadApiDocs, type ApiCatalogue, type ApiOperation } from "../degoog/api-docs.ts";
import { loadDegoogVersion, versionNote, VersionState, type DegoogVersion } from "../degoog/version.ts";
import { callableOperations } from "./api.ts";
import { ToolName, type ToolContext } from "./context.ts";

export interface Compatibility {
  docs: ApiCatalogue | null;
  degoog: DegoogVersion;
  operations: ApiOperation[];
  lines: string[];
  problems: string[];
}

const docsLine = (docs: ApiCatalogue | null, degoog: DegoogVersion, operations: number): string[] => {
  if (docs) return [`Degoog API docs loaded, ${operations} extra operations callable through ${ToolName.Api}.`];
  if (degoog.state === VersionState.TooOld) return [];
  return [`Degoog's API docs are unavailable, so search filters and ${ToolName.Api} are off. Check Degoog is reachable and, if it asks for one, the API key.`];
};

export const checkCompatibility = async (
  ctx: ToolContext,
  signal?: AbortSignal,
): Promise<Compatibility> => {
  const [docs, degoog] = await Promise.all([
    loadApiDocs(ctx.client, ctx.cache, signal),
    loadDegoogVersion(ctx.client, ctx.cache, signal),
  ]);
  const operations = callableOperations(docs);
  return {
    docs,
    degoog,
    operations,
    lines: [versionNote(degoog), ...docsLine(docs, degoog, operations.length)],
    problems: [
      ...(degoog.state === VersionState.Supported ? [] : [`degoog version ${degoog.state}`]),
      ...(docs ? [] : ["api docs unavailable"]),
    ],
  };
};

export const compatibilityData = (compat: Compatibility): Record<string, unknown> => ({
  degoogVersion: compat.degoog,
  apiDocs: docsSummary(compat.docs),
});
