import { afterAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { loadApiDocs } from "../src/degoog/api-docs.ts";
import { toZod } from "../src/degoog/schema-zod.ts";
import { filterShape, filtersFrom } from "../src/degoog/search-filters.ts";
import { apiDescription, callableOperations, runApiTool } from "../src/tools/api.ts";
import { runSearchTool, searchOwnShape } from "../src/tools/search.ts";
import { fakeDocs, fakeResult, fakeSearch, makeCtx, serveFake, structured, visibleText } from "./helpers.ts";

let docsAnswer: () => Response = () => Response.json(fakeDocs());

const degoog = serveFake((_request, url) => {
  if (url.pathname === "/api/docs") return docsAnswer();
  if (url.pathname === "/api/plugin/math/eval") {
    return Response.json({ ok: true, result: url.searchParams.get("expr") });
  }
  if (url.pathname === "/api/slots") return Response.json({ panels: [] });
  if (url.pathname.startsWith("/api/plugin/files/")) return Response.json({ path: url.pathname });
  if (url.pathname === "/api/search-tabs") return Response.json({ tabs: [] });
  return Response.json(fakeSearch([fakeResult({ url: "https://example.com/a" })]));
});

afterAll(async () => {
  await degoog.stop();
});

const lastHit = (): string => degoog.hits[degoog.hits.length - 1] ?? "";

describe("loading the docs", () => {
  test("asks Degoog once and serves the rest from cache", async () => {
    const ctx = makeCtx(degoog.url);
    const before = degoog.hits.length;

    expect((await loadApiDocs(ctx.client, ctx.cache))?.version).toBe("9.9.9");
    await loadApiDocs(ctx.client, ctx.cache);

    expect(degoog.hits.slice(before).filter((hit) => hit.startsWith("GET /api/docs"))).toHaveLength(1);
  });

  test("an older Degoog without docs is a null, remembered briefly", async () => {
    docsAnswer = () => new Response("nope", { status: 404 });
    try {
      const ctx = makeCtx(degoog.url);
      const before = degoog.hits.length;

      expect(await loadApiDocs(ctx.client, ctx.cache)).toBeNull();
      expect(await loadApiDocs(ctx.client, ctx.cache)).toBeNull();
      expect(degoog.hits.slice(before)).toHaveLength(1);
    } finally {
      docsAnswer = () => Response.json(fakeDocs());
    }
  });

  test("malformed operations are skipped, the rest still load", async () => {
    docsAnswer = () =>
      Response.json({ ...fakeDocs(), operations: [null, { id: 1 }, ...fakeDocs().operations] });
    try {
      const ctx = makeCtx(degoog.url);
      expect((await loadApiDocs(ctx.client, ctx.cache))?.operations).toEqual(fakeDocs().operations);
    } finally {
      docsAnswer = () => Response.json(fakeDocs());
    }
  });

  test("something that is not a catalogue is ignored", async () => {
    docsAnswer = () => Response.json({ hello: "world" });
    try {
      const ctx = makeCtx(degoog.url);
      expect(await loadApiDocs(ctx.client, ctx.cache)).toBeNull();
    } finally {
      docsAnswer = () => Response.json(fakeDocs());
    }
  });
});

describe("schemas", () => {
  test("integers keep their bounds and enums their values", () => {
    const page = toZod({ type: "integer", minimum: 1, maximum: 3 });
    expect(page.safeParse(2).success).toBe(true);
    expect(page.safeParse(4).success).toBe(false);
    expect(page.safeParse(1.5).success).toBe(false);

    const time = toZod({ type: "string", enum: ["any", "week"] });
    expect(time.safeParse("week").success).toBe(true);
    expect(time.safeParse("fortnight").success).toBe(false);
  });

  test("enums that are not strings are enforced too", () => {
    const level = toZod({ type: "integer", enum: [0, 1, 2] });
    expect(level.safeParse(2).success).toBe(true);
    expect(level.safeParse(3).success).toBe(false);

    const flag = toZod({ type: "boolean", enum: [true] });
    expect(flag.safeParse(true).success).toBe(true);
    expect(flag.safeParse(false).success).toBe(false);
  });

  test("objects only demand the fields Degoog marks required", () => {
    const schema = toZod({
      type: "object",
      required: ["expr"],
      properties: { expr: { type: "string" }, precision: { type: "integer" } },
    });
    expect(schema.safeParse({ expr: "1+1" }).success).toBe(true);
    expect(schema.safeParse({ precision: 2 }).success).toBe(false);
  });
});

describe("search filters", () => {
  test("come from the search route, minus what the MCP sets itself", () => {
    const shape = filterShape(fakeDocs());

    expect(Object.keys(shape).sort()).toEqual(["lang", "region", "time"]);
    expect(z.object(shape).safeParse({ time: "week" }).success).toBe(true);
    expect(z.object(shape).safeParse({ time: "fortnight" }).success).toBe(false);
    expect(shape.lang?.description).toBe("Language code");
  });

  test("are empty when Degoog published no docs", () => {
    expect(filterShape(null)).toEqual({});
  });

  test("only plain values that are not the tool's own fields are sent", () => {
    expect(
      filtersFrom({ query: "bun", maxResults: 3, time: "week", region: "it", nested: { a: 1 } }, searchOwnShape),
    ).toEqual({ time: "week", region: "it" });
  });

  test("reach Degoog on a search", async () => {
    const ctx = makeCtx(degoog.url);
    await runSearchTool(ctx, { query: "filters please", time: "week", region: "it" });

    expect(lastHit()).toContain("time=week");
    expect(lastHit()).toContain("region=it");
  });
});

describe("api tool", () => {
  const operations = callableOperations(fakeDocs());
  const ids = operations.map((op) => op.id);

  test("offers only readable, non destructive operations no other tool covers", () => {
    expect(ids).toContain("get-engines");
    expect(ids).toContain("plugin-math-get-eval");
    expect(ids).toContain("post-slots");
    expect(ids).not.toContain("get-search-stream");
    expect(ids).not.toContain("get-commands");
    expect(ids).not.toContain("get-logos-image-date-id");
    expect(ids).not.toContain("post-plugin-wipe");
  });

  test("describes each operation's fields, marking the required ones", () => {
    const description = apiDescription(operations);

    expect(description).toContain("- plugin-math-get-eval: Evaluate maths (query: expr*)");
    expect(description).toContain("- post-slots: Plugin panels (body: query)");
    expect(description).toContain("- get-engines: List engines\n");
  });

  test("an unknown or filtered out operation is an input error", async () => {
    const ctx = makeCtx(degoog.url);
    for (const operation of ["nope", "post-plugin-wipe", "get-search-stream"]) {
      const result = await runApiTool(ctx, operations, { operation });
      expect(result.isError).toBe(true);
      expect(structured(result).error).toMatchObject({ kind: "input" });
    }
  });

  test("validates against the published schema before calling Degoog", async () => {
    const ctx = makeCtx(degoog.url);
    const before = degoog.hits.length;

    const result = await runApiTool(ctx, operations, { operation: "plugin-math-get-eval", query: {} });

    expect(result.isError).toBe(true);
    expect(visibleText(result)).toContain("expr");
    expect(degoog.hits.length).toBe(before);
  });

  test("calls the operation and returns what Degoog said", async () => {
    const ctx = makeCtx(degoog.url);

    const result = await runApiTool(ctx, operations, {
      operation: "plugin-math-get-eval",
      query: { expr: "2+2", sneaky: "dropped" },
    });

    expect(result.isError).toBeFalsy();
    expect(lastHit()).toContain("expr=2%2B2");
    expect(lastHit()).not.toContain("sneaky");
    expect(visibleText(result)).toContain('"result": "2+2"');
    expect(structured(result)).toMatchObject({ operation: "plugin-math-get-eval", status: 200 });
  });

  test("posts the validated body", async () => {
    const ctx = makeCtx(degoog.url);

    await runApiTool(ctx, operations, { operation: "post-slots", body: { query: "weather" } });

    expect(lastHit()).toBe("POST /api/slots");
    expect(degoog.bodies[degoog.bodies.length - 1]).toEqual({ query: "weather" });
  });

  test("path parameters stay inside their segment", async () => {
    const ctx = makeCtx(degoog.url);

    await runApiTool(ctx, operations, { operation: "get-plugin-files-name", params: { name: "a/b" } });
    expect(lastHit()).toBe("GET /api/plugin/files/a%2Fb");

    const before = degoog.hits.length;
    for (const name of ["..", ".", ""]) {
      const result = await runApiTool(ctx, operations, { operation: "get-plugin-files-name", params: { name } });
      expect(result.isError).toBe(true);
    }
    expect(degoog.hits.length).toBe(before);
  });
});
