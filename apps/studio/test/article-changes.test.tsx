/**
 * RFC-0058 E5: "changed since your last visit" in the article editor. The pure part
 * (`lib/seen-changes.ts`: counts, who, the stops of "Next change") and `useArticleChanges`: the
 * baseline frozen on open, no banner on a first visit (a marker written instead), "Next change"
 * cycling through fields and blocks, "Mark as seen", the marker rewritten on a newer stored copy,
 * on the room's *Saved* and on unmount, and nothing at the `off` level.
 */
import type { BodyBlock, ContentEntry } from "@cloudhal/core-contracts";
import type { RevealRequest } from "@cloudhal/ui/editor";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ArticleChanges,
  useArticleChanges,
  useLatestReveal,
} from "../src/components/article-editor/useArticleChanges.ts";
import type { SyncState } from "../src/lib/live-fields.ts";
import { changeStops, entryChanges } from "../src/lib/seen-changes.ts";
import { buildMarker, diffMarker, SEEN_PREFIX, seenStore } from "../src/lib/seen-marks.ts";
import { configureLive } from "../src/lib/use-live.ts";
import {
  ACTOR_IDS,
  INSTANCE,
  meFor,
  on,
  type Reply,
  serve,
  testQueryClient,
  wrap,
} from "./roles-fixtures.tsx";
import { entry } from "./taxonomy-fixtures.ts";

const SELF = ACTOR_IDS.editor;
const AGENT = { kind: "agent" as const, id: "agk_claude0001", name: "Claude" };
const ME = { kind: "human" as const, id: SELF, name: "Ece" };
const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;
const block = (n: number, hash: string, by?: BodyBlock["by"]): BodyBlock => ({
  id: blk(n),
  hash: hash.repeat(64),
  ...(by ? { by } : {}),
});

const body = (blocks: BodyBlock[]): ContentEntry["body"] => ({
  format: "markdown",
  value: "First.\n\nSecond.\n\nThird.\n",
  blocks,
});

/** What the person saw last time, and the article now: the title, block 1 (by an agent) and
 * block 2 (by the person) changed. */
const OLD = entry({ title: "Old", body: body([block(0, "a"), block(1, "b"), block(2, "c")]) });
const NOW = entry({
  title: "New",
  rev: 5,
  body: body([block(0, "a"), block(1, "d", AGENT), block(2, "e", ME)]),
});

const PRESENCE: Reply = {
  status: 200,
  body: { live: "presence", seq: 1, nodes: [], runs: [], pollMs: 15_000 },
};
const OFF: Reply = { status: 409, body: { error: "live_off", message: "off" } };

const store = () => seenStore(localStorage, SELF, "site_1");
const markerRev = () => store().read("entry", "entry_1")?.rev;

function clearSeen() {
  for (const key of Object.keys(localStorage))
    if (key.startsWith(SEEN_PREFIX)) localStorage.removeItem(key);
}

const scrolled: Element[] = [];
beforeEach(() => {
  configureLive({ WebSocket: undefined, EventSource: undefined });
  clearSeen();
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});

afterEach(() => {
  configureLive(null);
  cleanup();
  clearSeen();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

interface Props {
  stored: ContentEntry | undefined;
  state: SyncState;
  fetch?: () => Promise<ContentEntry>;
}

function open(first: Props, lobby: Reply = PRESENCE) {
  const fetch = serve(
    on("GET", "/api/me", { status: 200, body: meFor("editor") }),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", "/api/sites/site_1/live", lobby),
  );
  const qc = testQueryClient();
  const hook = renderHook(
    (p: Props) => useArticleChanges({ siteId: "site_1", entryId: "entry_1", ...p }),
    {
      initialProps: first,
      wrapper: ({ children }: { children: ReactNode }) => wrap(children, "en", qc),
    },
  );
  return { hook, fetch };
}

const lobbyAsked = (fetch: ReturnType<typeof serve>) =>
  waitFor(() =>
    expect(fetch.mock.calls.some(([u]) => String(u).includes("/api/sites/site_1/live"))).toBe(true),
  );

const shownOf = async (hook: { result: { current: ArticleChanges } }) => {
  await waitFor(() => expect(hook.result.current.shown).toBeDefined());
  return hook.result.current.shown as NonNullable<ArticleChanges["shown"]>;
};

describe("seen-changes", () => {
  it("counts blocks in the body's order, other parts as fields, and names who but the person", async () => {
    const diff = await diffMarker(await buildMarker(OLD), NOW, SELF);
    const changes = entryChanges(diff, NOW);
    expect(changes.blocks).toEqual([
      { blockId: blk(1), index: 1 },
      { blockId: blk(2), index: 2 },
    ]);
    expect(changes.fields).toEqual(["title"]);
    expect(changes.by).toEqual([AGENT]);
    expect(changes.removed).toBe(0);
    expect(changes.count).toBe(3);
  });

  it("counts removed blocks and removed fields", async () => {
    const before = entry({ fields: { mood: "calm" }, body: body([block(0, "a"), block(1, "b")]) });
    const after = entry({ body: body([block(0, "a")]) });
    const changes = entryChanges(await diffMarker(await buildMarker(before), after), after);
    expect(changes.removed).toBe(1);
    expect(changes.fields).toEqual(["fields.mood"]);
    expect(changes.blocks).toEqual([]);
  });

  it("orders the stops as the form shows them, the blocks where the body is", () => {
    const changes = {
      blocks: [{ blockId: blk(1), index: 1 }],
      fields: ["fields.mood", "title", "body", "fields.hidden"],
      removed: 0,
      by: [],
      count: 3,
    };
    expect(changeStops(changes, ["title", "summary", "fields.mood", "body", "seo.title"])).toEqual([
      { field: "title" },
      { field: "fields.mood" },
      { field: "body" },
      { blockId: blk(1), index: 1 },
    ]);
    // A form without the body: the blocks come last.
    expect(changeStops(changes, ["title"])).toEqual([
      { field: "title" },
      { blockId: blk(1), index: 1 },
    ]);
  });
});

describe("useArticleChanges", { timeout: 30_000 }, () => {
  it("shows nothing on a first visit and writes a marker", async () => {
    const { hook } = open({ stored: NOW, state: "idle" });
    await waitFor(() => expect(markerRev()).toBe(5));
    expect(hook.result.current.shown).toBeUndefined();
    expect(hook.result.current.marks).toBeUndefined();
  });

  it("freezes the diff on open: counts, fields, the editor's marks and who", async () => {
    store().write("entry", "entry_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    const shown = await shownOf(hook);
    expect(shown.blocks.map((b) => b.blockId)).toEqual([blk(1), blk(2)]);
    expect(shown.by.map((a) => a.name)).toEqual(["Claude"]);
    expect(shown.since).toBeTypeOf("number");
    expect([...hook.result.current.fields]).toEqual(["title"]);
    expect(hook.result.current.marks).toEqual({
      blocks: [
        { blockId: blk(1), index: 1 },
        { blockId: blk(2), index: 2 },
      ],
      count: 3,
      label: "Changed since your last visit",
    });
    // Opening wrote nothing: the marker is still the last visit's.
    expect(markerRev()).toBe(3);
    // A later stored copy does not move the baseline; it is what the person sees now.
    hook.rerender({ stored: { ...NOW, rev: 6, title: "Newer" }, state: "idle" });
    await waitFor(() => expect(markerRev()).toBe(6));
    expect(hook.result.current.shown?.fields).toEqual(["title"]);
  });

  it("walks through the changes with Next change, round and round", async () => {
    document.body.innerHTML = `
      <div data-live-field="title"></div>
      <div data-live-field="body"><div class="ch-md-editor" data-mode="rich">
        <div class="ProseMirror"><p>1</p><p>2</p><p>3</p></div></div></div>`;
    store().write("entry", "entry_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    await shownOf(hook);
    const reveal = () => hook.result.current.reveal as RevealRequest | undefined;
    act(() => hook.result.current.next());
    expect(scrolled).toEqual([document.querySelector('[data-live-field="title"]')]);
    act(() => hook.result.current.next());
    expect(reveal()).toEqual({ blockId: blk(1), index: 1, nonce: 1 });
    act(() => hook.result.current.next());
    expect(reveal()).toEqual({ blockId: blk(2), index: 2, nonce: 2 });
    act(() => hook.result.current.next());
    expect(scrolled).toHaveLength(2);
    // Another count of blocks in the editor: by id only.
    document.querySelector(".ProseMirror")?.append(document.createElement("p"));
    act(() => hook.result.current.next());
    expect(reveal()).toEqual({ blockId: blk(1), nonce: 3 });
  });

  it("Mark as seen clears the marks and rewrites the marker", async () => {
    store().write("entry", "entry_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    await shownOf(hook);
    act(() => hook.result.current.markSeen());
    expect(hook.result.current.shown).toBeUndefined();
    expect(hook.result.current.marks).toBeUndefined();
    expect(hook.result.current.fields.size).toBe(0);
    const expected = await buildMarker(NOW);
    await waitFor(() => expect(store().read("entry", "entry_1")).toEqual(expected));
  });

  it("rewrites the marker on unmount and on pagehide", async () => {
    store().write("entry", "entry_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    await shownOf(hook);
    expect(markerRev()).toBe(3);
    window.dispatchEvent(new Event("pagehide"));
    expect(markerRev()).toBe(5);
    store().write("entry", "entry_1", await buildMarker(OLD));
    hook.unmount();
    expect(markerRev()).toBe(5);
  });

  it("reads the stored article on the room's Saved, at most every few seconds", async () => {
    store().write("entry", "entry_1", await buildMarker(OLD));
    const fetch = vi.fn(async () => ({ ...NOW, rev: 7, title: "Live" }));
    const { hook } = open({ stored: NOW, state: "idle", fetch });
    await shownOf(hook);
    hook.rerender({ stored: NOW, state: "saving", fetch });
    hook.rerender({ stored: NOW, state: "saved", fetch });
    await waitFor(() => expect(markerRev()).toBe(7));
    hook.rerender({ stored: NOW, state: "saving", fetch });
    hook.rerender({ stored: NOW, state: "saved", fetch });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does nothing at the off level", async () => {
    store().write("entry", "entry_1", await buildMarker(OLD));
    const { hook, fetch } = open({ stored: NOW, state: "idle" }, OFF);
    await lobbyAsked(fetch);
    await new Promise((r) => setTimeout(r, 50));
    expect(hook.result.current.shown).toBeUndefined();
    hook.rerender({ stored: { ...NOW, rev: 6 }, state: "idle" });
    hook.unmount();
    expect(markerRev()).toBe(3);
  });
});

describe("useLatestReveal", () => {
  it("passes on the request asked last, under a nonce that grows with either", () => {
    const hook = renderHook(
      ({ a, b }: { a?: RevealRequest; b?: RevealRequest }) => useLatestReveal(a, b),
      { initialProps: {} as { a?: RevealRequest; b?: RevealRequest } },
    );
    expect(hook.result.current).toBeUndefined();
    hook.rerender({ a: { index: 1, nonce: 1 } });
    expect(hook.result.current).toEqual({ index: 1, nonce: 1 });
    hook.rerender({ a: { index: 1, nonce: 1 }, b: { blockId: blk(2), nonce: 1 } });
    expect(hook.result.current).toEqual({ blockId: blk(2), nonce: 2 });
    hook.rerender({ a: { index: 0, nonce: 2 }, b: { blockId: blk(2), nonce: 1 } });
    expect(hook.result.current).toEqual({ index: 0, nonce: 3 });
    hook.rerender({ a: { index: 0, nonce: 2 }, b: { blockId: blk(1), nonce: 2 } });
    expect(hook.result.current).toEqual({ blockId: blk(1), nonce: 4 });
    // "Mark as seen" takes Next change's request away: nothing is revealed again.
    hook.rerender({ a: { index: 0, nonce: 2 } });
    expect(hook.result.current).toEqual({ blockId: blk(1), nonce: 4 });
  });
});
