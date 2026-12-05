/**
 * RFC-0051 §4 (phase C acceptance): invalid props in a surface, a component section, a body
 * fence, a markdown field value and the footer region show a labelled placeholder in place in
 * previews, and only a reason-only marker on the live site, which logs one `cloudhal.block_drop`
 * line per node and isolate.
 */
import type { ComponentSection, FieldDefinition, SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { renderComponentSection } from "../src/blocks.ts";
import {
  BLOCK_DROP_EVENT,
  DROP_LOG_CAP,
  dropPlaceholder,
  inWhere,
  logDrop,
  resetDropLog,
} from "../src/drops.ts";
import { renderFields } from "../src/fields.ts";
import { renderMarkdown } from "../src/markdown.ts";
import type { MediaContext } from "../src/media.ts";
import { renderSectionHtml } from "../src/preview.ts";
import { renderSurface } from "../src/surfaces.ts";

/** Words a placeholder carries that must never reach the live page. */
const ISSUE_TEXT = /is not shown|not in the catalog|must be|settings do not fit|<li>/;

const surface = (id: string, components: unknown[]): SurfaceSection =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as SurfaceSection;

/** A Heading whose `level` is a word: its props do not check, the Text beside it does. */
const badHeading = (id: string) =>
  surface(id, [
    { id: "root", component: "Stack", children: ["before", "title", "after"] },
    { id: "before", component: "Text", props: { text: "Before" } },
    { id: "title", component: "Heading", props: { text: "Title", level: "huge" } },
    { id: "after", component: "Text", props: { text: "After" } },
  ]);

const block: ComponentSection = {
  id: "sec_button0001",
  kind: "component",
  type: "button",
  props: { label: "Go", href: "javascript:alert(1)" },
};

const FENCE = [
  "Intro.",
  "",
  '```surface {"id":"calc","catalog":"blog@1","catalogVersion":"1.0"}',
  '{"id":"root","component":"Stack","children":["t"]}',
  '{"id":"t","component":"Heading","props":{"text":"Hi","level":"huge"}}',
  "```",
  "",
  "Outro.",
].join("\n");

const AGENDA: FieldDefinition = {
  key: "agenda",
  type: "richText",
  labels: { en: { label: "Agenda" } },
  localized: true,
};

const live = (path: string): MediaContext => ({ locale: "en", drop: { path } });
const preview: MediaContext = { locale: "en", preview: true };

/** The five drops of §4, rendered with `media`: [html, the marker id it must show]. */
function fixtures(
  media: MediaContext,
): Record<"surface" | "block" | "fence" | "field" | "footer", [string, string]> {
  const isPreview = media.preview === true;
  const fields = renderFields(
    {
      agenda: {
        def: AGENDA,
        value: '::button{label="Go" href="javascript:x"}',
        fromOriginal: false,
      },
    },
    { locale: "en", defaultLocale: "en", media },
  );
  return {
    surface: [
      renderSurface(badHeading("sec_surface0001"), {
        media: inWhere(media, "sections/sec_surface0001"),
        preview: isPreview,
      }),
      "sec_surface0001/title",
    ],
    block: [
      renderComponentSection(block, { media: inWhere(media, "sections/sec_button0001") }),
      "sec_button0001",
    ],
    fence: [renderMarkdown(FENCE, media), "calc/t"],
    field: [fields.agenda?.html ?? "", "::button#1"],
    footer: [
      renderSurface(badHeading("sec_footreg001"), {
        media: inWhere(media, "footer"),
        preview: isPreview,
      }),
      "sec_footreg001/title",
    ],
  };
}

describe("visible drops (RFC-0051 §4)", () => {
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    resetDropLog();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  const lines = (): Record<string, unknown>[] =>
    warn.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);

  it("draws a labelled placeholder in place in previews, and logs nothing", () => {
    const html = fixtures(preview);
    for (const [name, [out, id]] of Object.entries(html)) {
      expect(out, name).toContain(`class="ch-dropped" data-ch-dropped="${id}"`);
      expect(out, name).toContain('data-reason="props"');
      expect(out, name).toContain("Only previews show this note.");
      expect(out, name).not.toContain("<template");
    }
    // In place: between what still draws around it.
    const s = html.surface[0];
    expect(s.indexOf("Before")).toBeLessThan(s.indexOf("ch-dropped"));
    expect(s.indexOf("ch-dropped")).toBeLessThan(s.indexOf("After"));
    expect(html.surface[0]).toContain("Heading is not shown: its settings do not fit the block.");
    expect(html.surface[0]).toContain("<code>/components/2/props/level");
    expect(html.block[0]).toContain('data-section-id="sec_button0001"');
    const fence = html.fence[0];
    expect(fence.indexOf("Intro.")).toBeLessThan(fence.indexOf("ch-dropped"));
    expect(fence.indexOf("ch-dropped")).toBeLessThan(fence.indexOf("Outro."));
    expect(warn).not.toHaveBeenCalled();
  });

  it("leaves only the reason-only marker on the live site", () => {
    const html = fixtures(live("/events/launch"));
    for (const [name, [out, id]] of Object.entries(html)) {
      expect(out, name).toContain(
        `<template data-ch-dropped="${id}" data-reason="props"></template>`,
      );
      expect(out, name).not.toMatch(ISSUE_TEXT);
      expect(out, name).not.toContain("ch-dropped__");
      expect(out, name).not.toContain("javascript");
    }
    const s = html.surface[0];
    expect(s).toContain("Before");
    expect(s).toContain("After");
    expect(s).not.toContain(">Title<");
    expect(html.fence[0]).toContain("<p>Outro.</p>");
  });

  it("logs one cloudhal.block_drop line per node and isolate (the footer once for every page)", () => {
    fixtures(live("/a"));
    fixtures(live("/a"));
    const first = lines();
    expect(first.map((l) => [l.where, l.id])).toEqual([
      ["fields/agenda", "::button#1"],
      ["sections/sec_surface0001", "sec_surface0001/title"],
      ["sections/sec_button0001", "sec_button0001"],
      ["body", "calc/t"],
      ["footer", "sec_footreg001/title"],
    ]);
    expect(first[1]).toMatchObject({
      event: BLOCK_DROP_EVENT,
      path: "/a",
      reason: "props",
      component: "Heading",
    });
    expect(first[4]).not.toHaveProperty("path");
    warn.mockClear();
    fixtures(live("/b"));
    // Another page logs its own nodes again; the footer region is the same node everywhere.
    expect(lines().map((l) => l.where)).toEqual([
      "fields/agenda",
      "sections/sec_surface0001",
      "sections/sec_button0001",
      "body",
    ]);
  });

  it("keeps at most DROP_LOG_CAP keys, forgetting the oldest first", () => {
    const d = (n: number) => ({
      where: "body",
      id: `x${n}`,
      reason: "unknown" as const,
      issues: [],
    });
    for (let n = 0; n <= DROP_LOG_CAP; n++) logDrop(d(n), "/p");
    expect(warn).toHaveBeenCalledTimes(DROP_LOG_CAP + 1);
    logDrop(d(DROP_LOG_CAP), "/p");
    expect(warn).toHaveBeenCalledTimes(DROP_LOG_CAP + 1);
    logDrop(d(0), "/p");
    expect(warn).toHaveBeenCalledTimes(DROP_LOG_CAP + 2);
  });

  it("escapes every stored value and names each reason in the page's language", () => {
    const html = dropPlaceholder(
      {
        where: "body",
        id: '"><img src=x>',
        reason: "unknown",
        component: "<b>x</b>",
        issues: ["<i>"],
      },
      "tr",
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt; gösterilmiyor");
    expect(
      renderSectionHtml(surface("sec_surface0002", [{ id: "root", component: "Nope" }])),
    ).toContain('data-reason="unknown"');
  });
});
