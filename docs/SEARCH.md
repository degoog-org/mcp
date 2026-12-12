# Search

`search` for results, `retry_engine` for one engine, `command` for bangs, `api` for everything else Degoog publishes, and `discover` to find out what your instance can do.

## `search`

```json
{ "query": "bun http server", "type": "web", "page": 1, "engines": ["brave"] }
```

```text
Search ready: 8 results, 5 domains, 3 engines.
Suggested to read, in Degoog order: [S1], [S2], [S4].
Use scrape if snippets are not enough.
```

It normalizes the fields, merges results that resolve to the same URL and unions their engines, strips HTML out of titles and snippets, then hands the lot back in Degoog order. Every list has a cap, and every cap reports what it dropped.

`structuredContent` carries the result rows, engine timings, source overlap, related searches, and which ids are worth scraping. Image results also carry `image` and `thumbnail`, the original URLs rather than Degoog's proxy links.

## Slow engines

Searches read Degoog's result stream rather than waiting for the full response. Some engines, Google among them, send results a few at a time and can take half a minute to finish. The search stops at the first of:

1. Degoog finishing every engine.
2. Degoog reporting the results settled, which it does once every engine is done except those still sending results.
3. `degoog.timeout` running out.

If the stream breaks off before any of those, that counts as stopping early too. When it stops early, it returns what arrived, names the engines still sending results, and tells the model the list may be incomplete. Those results are not cached, so the next call asks Degoog again. It only fails when nothing arrived at all.

## Filters

Every filter Degoog's search route accepts shows up on `search`, `bundle_search`, `deep_search` and `retry_engine`: language, region, time range, dates, image filters, safe search, whatever your version has. They are read from Degoog's `/api/docs` when a session opens, with the allowed values and descriptions Degoog publishes, so a value Degoog would not accept is rejected before the call goes out. Upgrade Degoog and sessions opened once the five minute docs cache has expired pick up the new filters.

## What it will not do

It will not reorder results by authority, freshness, query match, domain, URL depth, HTTPS, or engine agreement.

It passes Degoog's own score through as `degoogScore` and reports engine agreement as a `reasons` string. Both are metadata for the model to weigh.

## Scrape recommendations

A recommendation whose URL or host recently failed a scrape still shows up in Degoog order. It carries `scrapeStatus: "recent_failure"` and the reason, so the model sees the warning and the order stays untouched.

## Search types

`discover` advertises the canonical types that `search`, `bundle_search` and `retry_engine` accept unchanged:

```json
{
  "searchTypes": ["web", "images", "news", "videos", "file", "weeb"],
  "aliasesAccepted": ["engine:images", "engine:news", "engine-images", "engine-news"]
}
```

Degoog's tab API names some tabs `engine:images` or `engine-news`. Anything matching those prefixes becomes an alias of the plain type and lands under `aliasesAccepted`, so it never gets offered as a first choice. Aliases still resolve, and older callers keep working. An `engine-` type with no canonical twin stays canonical, so a genuinely distinct tab never gets hidden.

Send a type it does not advertise and it still goes through, but the result carries a `typeWarning` pointing you back at `discover`.

Types backed by a Degoog plugin tab rather than an engine route to `/api/tab-search` automatically. They get the same filters, but they ignore `engines`. That is a Degoog API limit, not a choice made here.

## `retry_engine`

Re-runs one engine and returns the merged view Degoog gives back:

```text
Retried Bing News: that engine returned 8 results, merged with the other engines into 8 ranked results.
2 of the ranked results list Bing News as a source.
```

It resolves the engine from the id or name you passed, then reports it under Degoog's display name. When Degoog sends back no per-engine timing, the count comes back as unknown. A confident zero would be a lie.

## `command`

Runs a bang command that is enabled on your Degoog instance and returns what Degoog returns. `discover` lists the commands you can call. A command that is disabled in Degoog comes back as an error.

## `discover`

Search types, aliases, engine ids, commands, caps, and what is enabled. Point a model at this once per session and it stops guessing at your setup.

## `api`

```json
{ "operation": "plugin-math-slot-get-eval", "query": { "expr": "sqrt(16) + 2^3" } }
```

Calls one of the operations Degoog publishes at `/api/docs` and returns what Degoog said. The tool description lists the operation ids with their summaries, and `discover` returns them under `apiOperations`.

It only offers operations that:

- Degoog publishes for this API key. Admin routes, settings, easter eggs and disabled extensions never reach `/api/docs`.
- answer with JSON or text, so images, stylesheets, scripts, redirects and streams are left out.
- are not marked destructive.
- are not already covered by another tool, so search, retry, commands and autocomplete stay where they are.

Path, query and body fields are checked against Degoog's schema before anything is sent, and only the fields the schema names go out. Path parameters are encoded into their own segment, and `.` or `..` are refused. Results over 20,000 characters are cut and flagged as `truncated`.

## No autocomplete tool

There is not one, on purpose. Agents kept spending calls on suggestions that were never going to be evidence. It is still there internally, for opt in query expansion in [`bundle_search`](BUNDLE_SEARCH.md).

## Visible text

`search.textMode` behaves like the one documented in [SCRAPE.md](SCRAPE.md). `compact` keeps the summary short and leaves the detail in `structuredContent`.

## Caps

| Setting | Default | What it does |
| --- | --- | --- |
| `search.maxResults` | 8 | Results kept per search |
| `search.snippetChars` | 220 | Snippet length before truncation |
| `search.textMode` | `compact` | How much lands in visible text |

Full list in [SETTINGS.md](SETTINGS.md).
