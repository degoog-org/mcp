import { afterAll, describe, expect, test } from "bun:test";
import { minimumDegoogVersion } from "../package.json";
import {
  compareVersions,
  loadDegoogVersion,
  MINIMUM_DEGOOG_VERSION,
  versionNote,
  VersionState,
} from "../src/degoog/version.ts";
import { runDiscoverTool } from "../src/tools/discover.ts";
import { runHealthTool } from "../src/tools/health.ts";
import { fakeDegoogMeta, makeCtx, serveFake, structured, visibleText } from "./helpers.ts";

let versionAnswer: () => Response = () => Response.json({ version: "9.9.9" });

const degoog = serveFake((_request, url) => {
  if (url.pathname === "/api/version") return versionAnswer();
  const meta = fakeDegoogMeta(url.pathname);
  if (meta) return meta;
  if (url.pathname === "/healthz") return Response.json({ ok: true });
  if (url.pathname === "/api/search-tabs") return Response.json({ tabs: [] });
  if (url.pathname === "/api/commands") return Response.json({ commands: [] });
  return Response.json({});
});

afterAll(async () => {
  await degoog.stop();
});

const answering = async <T>(answer: () => Response, run: () => Promise<T>): Promise<T> => {
  versionAnswer = answer;
  try {
    return await run();
  } finally {
    versionAnswer = () => Response.json({ version: "9.9.9" });
  }
};

describe("comparing versions", () => {
  test("compares major, minor and patch, and ignores anything past a dash", () => {
    expect(compareVersions("1.3.0", "1.2.9")).toBe(1);
    expect(compareVersions("1.2.0", "1.3.0")).toBe(-1);
    expect(compareVersions("1.3.0-beta.1", "1.3.0")).toBe(0);
    expect(compareVersions("1.3.0", "1.3.0-beta.1")).toBe(0);
    expect(compareVersions("1.3.1-dev", "1.3.0")).toBe(1);
    expect(compareVersions("v2.0.0", "1.9.9")).toBe(1);
  });

  test("the minimum comes from package.json", () => {
    expect(MINIMUM_DEGOOG_VERSION).toBe(minimumDegoogVersion);
  });
});

describe("reading the Degoog version", () => {
  test("a new enough Degoog is supported", async () => {
    const ctx = makeCtx(degoog.url);
    expect(await loadDegoogVersion(ctx.client, ctx.cache)).toEqual({
      version: "9.9.9",
      minimum: MINIMUM_DEGOOG_VERSION,
      state: VersionState.Supported,
    });
  });

  test("an older version is too old", async () => {
    const result = await answering(
      () => Response.json({ version: "1.2.0" }),
      async () => {
        const ctx = makeCtx(degoog.url);
        return loadDegoogVersion(ctx.client, ctx.cache);
      },
    );
    expect(result.state).toBe(VersionState.TooOld);
    expect(versionNote(result)).toContain("Tell the user to update Degoog");
  });

  test("a Degoog without the version route predates it, so it is too old", async () => {
    const result = await answering(
      () => new Response("not found", { status: 404 }),
      async () => {
        const ctx = makeCtx(degoog.url);
        return loadDegoogVersion(ctx.client, ctx.cache);
      },
    );
    expect(result).toMatchObject({ version: null, state: VersionState.TooOld });
  });

  test("anything else is unknown, never a guess", async () => {
    const result = await answering(
      () => new Response("boom", { status: 500 }),
      async () => {
        const ctx = makeCtx(degoog.url);
        return loadDegoogVersion(ctx.client, ctx.cache);
      },
    );
    expect(result.state).toBe(VersionState.Unknown);
  });
});

describe("telling the model", () => {
  test("discover and health say when Degoog is too old", async () => {
    await answering(
      () => Response.json({ version: "1.2.0" }),
      async () => {
        const ctx = makeCtx(degoog.url);
        const discovered = await runDiscoverTool(ctx);
        const health = await runHealthTool(ctx, false);

        expect(visibleText(discovered)).toContain("older than");
        expect(structured(discovered).problems).toContain("degoog version too-old");
        expect(structured(discovered).degoogVersion).toMatchObject({ version: "1.2.0", state: "too-old" });
        expect(visibleText(health)).toContain("Tell the user to update Degoog");
      },
    );
  });

  test("a supported Degoog adds no problems", async () => {
    const ctx = makeCtx(degoog.url);
    const discovered = await runDiscoverTool(ctx);

    expect(structured(discovered).problems).toEqual([]);
    expect(visibleText(discovered)).toContain("is supported");
  });
});
