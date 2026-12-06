/**
 * RFC-0054 §2 and invariant 2: the catalog prompt's tiers stay within their caps and never grow
 * past `prompt-budget.json` without a reviewed edit (`node scripts/prompt-budget.ts --update`),
 * and `full` holds every name and topic, so nothing is reachable only by asking.
 */
import { describe, expect, it } from "vitest";
import BUDGET from "../prompt-budget.json" with { type: "json" };
import { measurePrompt } from "../src/surfaces/prompt/measure.ts";
import {
  catalogPrompt,
  catalogPromptFor,
  createCatalog,
  estimateTokens,
  PROMPT_CAPS,
  PROMPT_TOPICS,
  type TopicId,
} from "../src/surfaces.ts";

const now = measurePrompt();
const catalog = createCatalog({ name: "blog" });

/** `name: now (recorded)` for every entry of `now` above its recorded size. */
function grown(now: Readonly<Record<string, number>>, was: Readonly<Record<string, number>>) {
  return Object.entries(now)
    .filter(([k, v]) => v > (was[k] ?? 0))
    .map(([k, v]) => `${k}: ${v} (recorded ${was[k] ?? "none"})`);
}

describe("prompt budget (RFC-0054 §2)", () => {
  it("keeps the index, the core and every chunk and topic under their caps", () => {
    expect(now.index).toBeLessThanOrEqual(PROMPT_CAPS.index);
    expect(now.core).toBeLessThanOrEqual(PROMPT_CAPS.core);
    const over = [...Object.entries(now.chunks), ...Object.entries(now.topics)].filter(
      ([, v]) => v > PROMPT_CAPS.chunk,
    );
    expect(over).toEqual([]);
  });

  it("grows nothing past prompt-budget.json (edit it in the same PR, for review)", () => {
    expect([
      ...grown(
        { index: now.index, core: now.core, full: now.full },
        { index: BUDGET.index, core: BUDGET.core, full: BUDGET.full },
      ),
      ...grown(now.chunks, BUDGET.chunks),
      ...grown(now.topics, BUDGET.topics),
    ]).toEqual([]);
  });

  it("full holds every component and every topic", () => {
    const full = catalogPrompt(catalog);
    for (const name of catalog.names()) expect(full).toContain(`### ${name} (`);
    for (const t of PROMPT_TOPICS) expect(full).toContain(`## Topic: ${t}`);
  });

  it("the index names every component; core adds the rules and the core-tier chunks", () => {
    const index = catalogPromptFor(catalog, { detail: "index" }).text;
    for (const name of catalog.names()) expect(index).toContain(`- ${name}`);
    const core = catalogPromptFor(catalog, { detail: "core" }).text;
    expect(core).toContain("## Rules");
    expect(core).toContain("### Stack (");
    expect(core).not.toContain("### Carousel (");
  });

  it("adds the chunks and topics asked for, and reports unknown names", () => {
    const r = catalogPromptFor(catalog, {
      detail: "core",
      components: ["Carousel", "Stack", "Slideshow"],
      topics: ["motion", "nope" as TopicId],
    });
    expect(r.text).toContain("### Carousel (");
    expect(r.text).toContain("## Topic: motion");
    expect(r.included.topics).toEqual(["motion"]);
    expect(r.included.components).toContain("Carousel");
    expect(r.unknown).toEqual(["Slideshow", "topic:nope"]);
    expect(r.tokens).toBe(estimateTokens(r.text));
  });

  it("estimates tokens as UTF-8 bytes ÷ 4, rounded up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcde")).toBe(2);
    expect(estimateTokens("ğ")).toBe(1);
  });
});
