/**
 * RFC-0056 §4 (phase C): the `agent-tools` runtime module (`/_cloudhal/agent-tools.<n>.js`), the
 * site's read-only WebMCP tools. `KitLayout` loads it only on a published page of a site whose
 * `agents.webmcp` is on and whose search answers (`../src/agent-tools.ts`), from a
 * `script[data-ch-agent-tools]` whose `data-endpoint` is the page's locale's `search.json`.
 *
 * - It does nothing unless `'modelContext' in document` and `document.modelContext.registerTool`
 *   is a function (the draft of 27 May 2026; `navigator.modelContext` is never used). It registers
 *   with an `AbortSignal` that is aborted on `pagehide` and registers again on a `pageshow` from the
 *   back/forward cache. It never sets `exposedTo`, so the tool is same-origin only (invariant 4).
 * - One tool, `search_site`, exactly RFC-0056 §4's: platform text only (invariant 5), annotated
 *   `readOnlyHint` and `untrustedContentHint` (the hits are text people and agents wrote).
 * - `execute` checks the input itself (the schema is advice to the agent, not a guarantee), asks
 *   the same-origin endpoint (no redirect is followed), and answers `{ total, hits }`: each hit's
 *   `title`, absolute same-origin `href` (others are dropped), `kind` and `snippet` as plain text
 *   (the server's marked HTML read by `DOMParser`'s inert document, `textContent` only), 1,500
 *   characters of snippets in all. A refusal is `{ error, message }`: `invalid_input`, `busy`
 *   (a `429`, with `retryAfter` in seconds from `Retry-After`) or `unavailable`; it never throws.
 *
 * Writes nothing into the page and talks to no other origin. Built by
 * `node scripts/runtime-modules.ts` (never edit the generated file).
 */

type Json = Record<string, unknown>;
interface ModelContext {
  registerTool?: (tool: object, options: { signal: AbortSignal }) => unknown;
}

const KINDS = ["page", "article", "term", "author"];
/** Characters of snippet text one answer carries in all (RFC-0056 §4). */
const SNIPPETS = 1500;
const d = document;

/** An absolute URL on this page's origin, or undefined for anything else. */
function local(href: unknown): string | undefined {
  if (typeof href !== "string") return undefined;
  try {
    const u = new URL(href, location.href);
    return u.origin === location.origin ? u.href : undefined;
  } catch {
    return undefined;
  }
}

const text = (html: unknown) =>
  typeof html === "string"
    ? (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").trim()
    : "";

const refuse = (error: string, message: string, more?: Json) => ({ error, message, ...more });

/** What `check` refuses with: the schema in words. */
const RULES =
  "Give query (1 to 200 characters) and optionally kind (page, article, term or author) and page (1 to 50), nothing else.";

/** The checked input, or undefined when it breaks the schema. */
function check(input: unknown): { query: string; kind?: string; page?: number } | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const { query, kind, page, ...rest } = input as Json;
  const n = page as number;
  const ok =
    !Object.keys(rest).length &&
    typeof query === "string" &&
    query.trim() !== "" &&
    query.length <= 200 &&
    (kind === undefined || KINDS.includes(kind as string)) &&
    (page === undefined || (Number.isInteger(n) && n >= 1 && n <= 50));
  if (!ok) return undefined;
  return {
    query: query.trim(),
    ...(kind ? { kind: kind as string } : {}),
    ...(n ? { page: n } : {}),
  };
}

async function search(endpoint: string, input: unknown) {
  const q = check(input);
  if (!q) return refuse("invalid_input", RULES);
  const url = new URL(endpoint);
  url.searchParams.set("q", q.query);
  if (q.kind) url.searchParams.set("kinds", q.kind);
  if (q.page) url.searchParams.set("page", String(q.page));
  const down = refuse("unavailable", "Search did not answer. Try again later.");
  let json: Json;
  try {
    const res = await fetch(url, { headers: { accept: "application/json" }, redirect: "error" });
    if (res.status === 429) {
      const wait = Math.min(
        3600,
        Math.max(1, Number.parseInt(res.headers.get("retry-after") ?? "", 10) || 60),
      );
      return refuse("busy", `Too many searches. Wait ${wait} seconds, then search again.`, {
        retryAfter: wait,
      });
    }
    if (!res.ok) return down;
    json = await res.json();
  } catch {
    return down;
  }
  let left = SNIPPETS;
  const hits = [];
  for (const h of Array.isArray(json.hits) ? (json.hits as Json[]) : []) {
    const href = local(h?.href);
    if (!href || typeof h.title !== "string") continue;
    const snippet = text(h.snippetHtml).slice(0, left);
    left -= snippet.length;
    hits.push({
      title: h.title,
      href,
      kind: KINDS.includes(h.kind as string) ? h.kind : "article",
      snippet,
    });
  }
  return { total: typeof json.total === "number" ? json.total : hits.length, hits };
}

const tag = d.querySelector("script[data-ch-agent-tools]");
const endpoint = local(tag?.getAttribute("data-endpoint"));
const mc = "modelContext" in d ? (d as { modelContext?: ModelContext }).modelContext : undefined;

if (endpoint && typeof mc?.registerTool === "function") {
  const tool = {
    name: "search_site",
    title: "Search this site",
    description: "Search the published pages and articles of this site.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 200 },
        kind: { type: "string", enum: KINDS },
        page: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: (input: unknown) => search(endpoint, input),
  };
  let ctl: AbortController | undefined;
  const register = () => {
    ctl = new AbortController();
    try {
      const r = mc.registerTool?.(tool, { signal: ctl.signal });
      if (r instanceof Promise) r.catch(() => {});
    } catch {
      // not allowed here (Permissions-Policy) or already registered: the page works without it
    }
  };
  register();
  addEventListener("pagehide", () => ctl?.abort());
  addEventListener("pageshow", (e) => {
    if (e.persisted) register();
  });
}
