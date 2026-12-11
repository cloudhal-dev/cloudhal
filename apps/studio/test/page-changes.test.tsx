/**
 * RFC-0058 E6: "changed since your last visit" in the page editor. The pure part
 * (`lib/seen-page-changes.ts`: sections changed, new and removed, title and SEO, blocks in
 * rich-text sections, who, the stops of "Next change") and `usePageChanges`: the baseline frozen
 * on open, no banner on a first visit (a marker written instead), "Next change" through fields,
 * section cards and blocks, "Mark as seen", the marker rewritten on a newer stored copy, on the
 * room's *Saved*, on `pagehide` and on unmount, and nothing at the `off` level.
 */
import type { Page } from "@cloudhal/core-contracts";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type PageChangesState,
  usePageChanges,
} from "../src/components/page-editor/usePageChanges.ts";
import type { SyncState } from "../src/lib/live-fields.ts";
import { buildMarker, SEEN_PREFIX, seenStore } from "../src/lib/seen-marks.ts";
import { pageChanges, pageStops } from "../src/lib/seen-page-changes.ts";
import { configureLive } from "../src/lib/use-live.ts";
import {
  AGENT,
  blk,
  GONE,
  HERO,
  IMAGE,
  LIST,
  NOW,
  OLD,
  page,
  TEXT,
} from "./page-changes-fixtures.ts";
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

const SELF = ACTOR_IDS.editor;
const PRESENCE: Reply = {
  status: 200,
  body: { live: "presence", seq: 1, nodes: [], runs: [], pollMs: 15_000 },
};
const OFF: Reply = { status: 409, body: { error: "live_off", message: "off" } };

const store = () => seenStore(localStorage, SELF, "site_1");
const markerRev = () => store().read("page", "page_1")?.rev;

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
  stored: Page | undefined;
  state: SyncState;
  fetch?: () => Promise<Page>;
}

function open(first: Props, lobby: Reply = PRESENCE) {
  const fetch = serve(
    on("GET", "/api/me", { status: 200, body: meFor("editor") }),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", "/api/sites/site_1/live", lobby),
  );
  const qc = testQueryClient();
  const hook = renderHook(
    (p: Props) => usePageChanges({ siteId: "site_1", pageId: "page_1", ...p }),
    {
      initialProps: first,
      wrapper: ({ children }: { children: ReactNode }) => wrap(children, "en", qc),
    },
  );
  return { hook, fetch };
}

const shownOf = async (hook: { result: { current: PageChangesState } }) => {
  await waitFor(() => expect(hook.result.current.shown).toBeDefined());
  return hook.result.current.shown as NonNullable<PageChangesState["shown"]>;
};

/** The form as the page editor draws it: fields, then one card per section. */
function drawForm() {
  const card = (id: string, n: number, editor = "") =>
    `<section id="section-${id}" aria-labelledby="t-${id}"><h3 id="t-${id}">${id}</h3>
      <div data-live-field="sections" data-live-pointer="/sections/${n}">${editor}</div></section>`;
  document.body.innerHTML = `
    <div data-live-field="title"></div><div data-live-field="path"></div>
    <div data-live-field="seo.title"></div><div data-live-field="seo.description"></div>
    ${card(HERO, 0)}
    ${card(TEXT, 1, '<div class="ch-md-editor" data-mode="rich"><div class="ProseMirror"><p>1</p><p>2</p><p>3</p></div></div>')}
    ${card(IMAGE, 2)}
    ${card(LIST, 3)}`;
}

describe("seen-page-changes", () => {
  it("finds sections changed, new and removed, the title and SEO, and blocks in sections", async () => {
    const changes = await pageChanges(await buildMarker(OLD), NOW, SELF);
    expect(changes.sections).toEqual([
      { id: HERO, added: false },
      { id: TEXT, added: false },
      { id: LIST, added: true },
    ]);
    expect(changes.fields).toEqual(["title", "seo.title"]);
    expect(changes.removed).toEqual([{ id: GONE, name: { kind: "hero", text: "Old offer" } }]);
    expect(changes.blocks).toEqual({
      [TEXT]: { blocks: [{ blockId: blk(1), index: 1 }], count: 3 },
    });
    expect(changes.by).toEqual([AGENT]);
  });

  it("never names the person looking as who changed a block", async () => {
    const changes = await pageChanges(await buildMarker(OLD), NOW, AGENT.id);
    expect(changes.by).toEqual([]);
    expect(changes.blocks[TEXT]?.blocks).toHaveLength(1);
  });

  it("reads an older marker without page details: SEO as one field, removals unnamed, no blocks", async () => {
    const { page: _details, ...older } = await buildMarker(OLD);
    const changes = await pageChanges(older, NOW, SELF);
    expect(changes.fields).toEqual(["title", "seo"]);
    expect(changes.removed).toEqual([{ id: GONE }]);
    expect(changes.blocks).toEqual({});
    expect(changes.sections.map((s) => s.id)).toEqual([HERO, TEXT, LIST]);
  });

  it("names a section by its kind and text, cut to a few words", async () => {
    const long = "x".repeat(80);
    const marker = await buildMarker(
      page({
        sections: [
          { id: "sec_a0000001", kind: "richText", format: "markdown", body: `\n\n## ${long}\n` },
          {
            id: "sec_b0000001",
            kind: "surface",
            catalog: "cloudhal@1",
            components: [{ id: "root", component: "Stack" }],
          },
        ],
      }),
    );
    expect(marker.page?.names.sec_a0000001).toEqual({
      kind: "richText",
      text: `${"x".repeat(60)}…`,
    });
    expect(marker.page?.names.sec_b0000001).toEqual({ kind: "surface" });
  });

  it("orders the stops: fields as the form shows them, then sections with their blocks", async () => {
    const changes = await pageChanges(await buildMarker(OLD), NOW, SELF);
    const order = ["title", "path", "seo.title", "seo.description", "sections"];
    expect(pageStops(changes, order)).toEqual([
      { field: "title" },
      { field: "seo.title" },
      { sectionId: HERO },
      { sectionId: TEXT, blockId: blk(1), index: 1 },
      { sectionId: LIST },
    ]);
    // An older marker's SEO stops where the first SEO field is.
    expect(pageStops({ ...changes, fields: ["seo", "title"] }, order).slice(0, 2)).toEqual([
      { field: "title" },
      { field: "seo" },
    ]);
  });
});

describe("usePageChanges", { timeout: 30_000 }, () => {
  it("shows nothing on a first visit and writes a marker", async () => {
    const { hook } = open({ stored: NOW, state: "idle" });
    await waitFor(() => expect(markerRev()).toBe(5));
    expect(hook.result.current.shown).toBeUndefined();
    expect(hook.result.current.sectionMark(HERO)).toBeUndefined();
  });

  it("freezes the diff on open: badges, field badges and a section's block marks", async () => {
    store().write("page", "page_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    const shown = await shownOf(hook);
    expect(shown.since).toBeTypeOf("number");
    const c = hook.result.current;
    expect([HERO, TEXT, IMAGE, LIST].map(c.sectionMark)).toEqual([
      "changed",
      "changed",
      undefined,
      "new",
    ]);
    expect([...c.fields]).toEqual(["title", "seo.title"]);
    expect(c.marksFor(TEXT)).toEqual({
      blocks: [{ blockId: blk(1), index: 1 }],
      count: 3,
      label: "Changed since your last visit",
    });
    expect(c.marksFor(HERO)).toBeUndefined();
    // Opening wrote nothing: the marker is still the last visit's.
    expect(markerRev()).toBe(3);
    // A later stored copy does not move the baseline; it is what the person sees now.
    hook.rerender({ stored: { ...NOW, rev: 6, title: "Newer" }, state: "idle" });
    await waitFor(() => expect(markerRev()).toBe(6));
    expect(hook.result.current.shown?.fields).toEqual(["title", "seo.title"]);
  });

  it("walks through fields, section cards and blocks with Next change, round and round", async () => {
    drawForm();
    store().write("page", "page_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    await shownOf(hook);
    const next = () => act(() => hook.result.current.next());
    const field = (name: string) => document.querySelector(`[data-live-field="${name}"]`);
    next();
    expect(scrolled.at(-1)).toBe(field("title"));
    next();
    expect(scrolled.at(-1)).toBe(field("seo.title"));
    next();
    // A section: its card scrolls into view and its heading takes focus.
    expect(scrolled.at(-1)).toBe(document.getElementById(`section-${HERO}`));
    expect(document.activeElement).toBe(document.getElementById(`t-${HERO}`));
    expect(document.activeElement).toHaveAttribute("tabindex", "-1");
    next();
    // A block: revealed in its own section's editor alone, by place (same count).
    expect(hook.result.current.revealFor(TEXT)).toEqual({ blockId: blk(1), index: 1, nonce: 1 });
    expect(hook.result.current.revealFor(HERO)).toBeUndefined();
    next();
    expect(scrolled.at(-1)).toBe(document.getElementById(`section-${LIST}`));
    next();
    expect(scrolled.at(-1)).toBe(field("title"));
    // Another count of blocks in that editor: by id only; Markdown mode: the section.
    document.querySelector(".ProseMirror")?.append(document.createElement("p"));
    for (let i = 0; i < 3; i++) next();
    expect(hook.result.current.revealFor(TEXT)).toEqual({ blockId: blk(1), nonce: 2 });
    document.querySelector(".ch-md-editor")?.setAttribute("data-mode", "markdown");
    for (let i = 0; i < 5; i++) next();
    expect(scrolled.at(-1)).toBe(document.getElementById(`section-${TEXT}`));
  });

  it("Mark as seen clears the marks and rewrites the marker", async () => {
    store().write("page", "page_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    await shownOf(hook);
    act(() => hook.result.current.markSeen());
    const c = hook.result.current;
    expect(c.shown).toBeUndefined();
    expect(c.sectionMark(HERO)).toBeUndefined();
    expect(c.marksFor(TEXT)).toBeUndefined();
    expect(c.fields.size).toBe(0);
    const expected = await buildMarker(NOW);
    await waitFor(() => expect(store().read("page", "page_1")).toEqual(expected));
  });

  it("rewrites the marker on unmount and on pagehide", async () => {
    store().write("page", "page_1", await buildMarker(OLD));
    const { hook } = open({ stored: NOW, state: "idle" });
    await shownOf(hook);
    expect(markerRev()).toBe(3);
    window.dispatchEvent(new Event("pagehide"));
    expect(markerRev()).toBe(5);
    store().write("page", "page_1", await buildMarker(OLD));
    hook.unmount();
    expect(markerRev()).toBe(5);
  });

  it("reads the stored page on the room's Saved, at most every few seconds", async () => {
    store().write("page", "page_1", await buildMarker(OLD));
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
    store().write("page", "page_1", await buildMarker(OLD));
    const { hook, fetch } = open({ stored: NOW, state: "idle" }, OFF);
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes("/api/sites/site_1/live"))).toBe(
        true,
      ),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(hook.result.current.shown).toBeUndefined();
    expect(hook.result.current.sectionMark(HERO)).toBeUndefined();
    hook.rerender({ stored: { ...NOW, rev: 6 }, state: "idle" });
    hook.unmount();
    expect(markerRev()).toBe(3);
  });
});
