// @vitest-environment happy-dom
/**
 * RFC-0056 §4 (phase C): agent-tools.1.js registers `search_site` once through
 * `document.modelContext.registerTool(tool, { signal })` (never `exposedTo`), and only when the
 * page has WebMCP and names a same-origin endpoint. Its `execute` checks the input itself, asks
 * the page's locale's `search.json` on this origin, answers plain-text snippets (1,500 characters
 * in all) with same-origin links only, and turns a 429 or a failure into a short refusal instead
 * of throwing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: object;
  exposedTo?: unknown;
  execute(input: unknown): Promise<Record<string, unknown>>;
}
interface Registered {
  tool: Tool;
  options: { signal: AbortSignal };
}
const dom = globalThis as unknown as {
  document: { body: { innerHTML: string } } & Record<string, unknown>;
  location: { origin: string; href: string };
  dispatchEvent(e: unknown): boolean;
  Event: new (type: string) => unknown;
};
const doc = () => dom.document;

const dataUrl = (code: string) =>
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
let loads = 0;
let registered: Registered[];
let asked: string[];
let answer: () => Response | Promise<Response>;

/** The page: the module's tag (inert here) and, unless `bare`, a WebMCP `modelContext`. */
async function load(
  options: { endpoint?: string; context?: object | "none"; register?: () => unknown } = {},
): Promise<void> {
  const endpoint = options.endpoint ?? "/tr/search.json";
  doc().body.innerHTML = `<script type="text/x-inert" data-ch-agent-tools data-endpoint="${endpoint}"></script>`;
  // each load's registrations go to its own test's list (listeners outlive a test)
  const into = registered;
  if (options.context !== "none")
    Object.defineProperty(doc(), "modelContext", {
      configurable: true,
      value: options.context ?? {
        registerTool(tool: Tool, opts: { signal: AbortSignal }) {
          into.push({ tool, options: opts });
          return options.register?.();
        },
      },
    });
  await import(/* @vite-ignore */ dataUrl(`${clientModule("agent-tools").code}\n//${++loads}`));
}

const tool = () => {
  expect(registered).toHaveLength(1);
  return (registered[0] as Registered).tool;
};

beforeEach(() => {
  registered = [];
  asked = [];
  answer = () => Response.json({ total: 0, hits: [] });
  vi.stubGlobal("fetch", async (url: URL | string, init?: RequestInit) => {
    asked.push(String(url));
    expect(init?.redirect).toBe("error");
    return answer();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete doc().modelContext;
  doc().body.innerHTML = "";
});

describe("agent-tools.1.js (RFC-0056 §4)", () => {
  it("does nothing without WebMCP, or without registerTool", async () => {
    await load({ context: "none" });
    expect("modelContext" in doc()).toBe(false);
    await load({ context: {} });
    await load({ context: { registerTool: "no" } });
    expect(registered).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("registers search_site once, as RFC-0056 §4 writes it, same-origin only", async () => {
    await load();
    const t = tool();
    expect(t.name).toBe("search_site");
    expect(t.title).toBe("Search this site");
    expect(t.description).toBe("Search the published pages and articles of this site.");
    expect(t.inputSchema).toEqual({
      type: "object",
      properties: {
        query: { type: "string", maxLength: 200 },
        kind: { type: "string", enum: ["page", "article", "term", "author"] },
        page: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    });
    expect(t.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true });
    expect("exposedTo" in t).toBe(false);
    expect(Object.keys((registered[0] as Registered).options)).toEqual(["signal"]);
    expect(asked).toEqual([]);
  });

  it("unregisters on pagehide and registers again from the back/forward cache", async () => {
    await load();
    const first = registered[0] as Registered;
    expect(first.options.signal.aborted).toBe(false);
    dom.dispatchEvent(new dom.Event("pagehide"));
    expect(first.options.signal.aborted).toBe(true);
    const shown = new dom.Event("pageshow") as { persisted?: boolean };
    Object.defineProperty(shown, "persisted", { value: true });
    dom.dispatchEvent(shown);
    expect(registered).toHaveLength(2);
    expect((registered[1] as Registered).options.signal.aborted).toBe(false);
  });

  it("survives a registerTool that throws or rejects", async () => {
    await expect(
      load({
        register: () => {
          throw new Error("NotAllowedError");
        },
      }),
    ).resolves.toBeUndefined();
    await expect(
      load({ register: () => Promise.reject(new Error("no")) }),
    ).resolves.toBeUndefined();
  });

  it("registers nothing for an endpoint on another origin", async () => {
    await load({ endpoint: "https://elsewhere.example/search.json" });
    await load({ endpoint: "//elsewhere.example/search.json" });
    expect(registered).toEqual([]);
  });

  it("checks the input itself and asks nothing for a bad one", async () => {
    await load();
    const t = tool();
    for (const input of [
      undefined,
      null,
      "ferry",
      ["ferry"],
      {},
      { query: "" },
      { query: "   " },
      { query: 7 },
      { query: "x".repeat(201) },
      { query: "ferry", kind: "comment" },
      { query: "ferry", page: 0 },
      { query: "ferry", page: 51 },
      { query: "ferry", page: 1.5 },
      { query: "ferry", page: "2" },
      { query: "ferry", exposedTo: ["*"] },
    ]) {
      const out = await t.execute(input);
      expect(out.error, JSON.stringify(input)).toBe("invalid_input");
      expect(String(out.message)).toContain("query");
    }
    expect(asked).toEqual([]);
  });

  it("asks the locale's search.json on this origin and answers plain text", async () => {
    await load();
    const origin = dom.location.origin;
    answer = () =>
      Response.json({
        query: "ferry",
        total: 12,
        page: 2,
        pages: 2,
        stale: false,
        hits: [
          {
            title: "Ferry times",
            href: "/tr/ferry",
            kind: "page",
            snippetHtml: "The <mark>ferry</mark> &amp; the bus <img src=x onerror=alert(1)>",
          },
          {
            title: "Elsewhere",
            href: "https://elsewhere.example/x",
            kind: "page",
            snippetHtml: "",
          },
          { title: "Script", href: "javascript:alert(1)", kind: "page", snippetHtml: "" },
          {
            title: "Protocol-relative",
            href: "//elsewhere.example/y",
            kind: "page",
            snippetHtml: "",
          },
          { title: "Odd kind", href: `${origin}/tr/odd`, kind: "comment", snippetHtml: "x" },
          { href: "/tr/untitled", kind: "article", snippetHtml: "no title" },
        ],
      });
    const out = await tool().execute({ query: " ferry ", kind: "article", page: 2 });
    const url = new URL(asked[0] as string);
    expect(url.origin).toBe(origin);
    expect(url.pathname).toBe("/tr/search.json");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "ferry",
      kinds: "article",
      page: "2",
    });
    expect(out).toEqual({
      total: 12,
      hits: [
        {
          title: "Ferry times",
          href: `${origin}/tr/ferry`,
          kind: "page",
          snippet: "The ferry & the bus",
        },
        { title: "Odd kind", href: `${origin}/tr/odd`, kind: "article", snippet: "x" },
      ],
    });
  });

  it("carries at most 1,500 characters of snippets in all", async () => {
    await load();
    answer = () =>
      Response.json({
        total: 8,
        hits: Array.from({ length: 8 }, (_, i) => ({
          title: `Hit ${i}`,
          href: `/p${i}`,
          kind: "article",
          snippetHtml: `<mark>${"a".repeat(400)}</mark>`,
        })),
      });
    const out = (await tool().execute({ query: "a" })) as { hits: { snippet: string }[] };
    expect(out.hits).toHaveLength(8);
    const lengths = out.hits.map((h) => h.snippet.length);
    expect(lengths).toEqual([400, 400, 400, 300, 0, 0, 0, 0]);
    expect(lengths.reduce((a, b) => a + b, 0)).toBe(1500);
  });

  it("tells the agent to wait on a 429, with Retry-After", async () => {
    await load();
    answer = () => new Response(null, { status: 429, headers: { "retry-after": "7" } });
    const out = await tool().execute({ query: "ferry" });
    expect(out).toMatchObject({ error: "busy", retryAfter: 7 });
    expect(String(out.message)).toContain("7 seconds");
    answer = () => new Response(null, { status: 429 });
    expect(await tool().execute({ query: "ferry" })).toMatchObject({ retryAfter: 60 });
  });

  it("answers a failure as unavailable, never throwing", async () => {
    await load();
    for (const next of [
      () => new Response(null, { status: 404 }),
      () => new Response("not json", { headers: { "content-type": "application/json" } }),
      () => Promise.reject(new TypeError("Failed to fetch")),
    ]) {
      answer = next;
      expect(await tool().execute({ query: "ferry" })).toMatchObject({ error: "unavailable" });
    }
    answer = () => Response.json({ hits: "nope" });
    expect(await tool().execute({ query: "ferry" })).toEqual({ total: 0, hits: [] });
  });
});
