/**
 * RFC-0058 E3's Follow target for pages (`lib/live-follow-page.ts`): the rules' order (presence
 * block then pointer, claims, latest stamped block in a section, presence field), a block revealed
 * in the section that holds it (by place when the counts agree, by id in a live body, else the
 * section), pointers to sections and to top-level fields, `sections` never a field target, and
 * people never followed.
 */
import type { BodyBlock, LiveClaim, LivePresence, Section } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import type { EditorShape } from "../src/lib/live-follow.ts";
import {
  type PageFollowInput,
  pageCandidates,
  pageFollowTarget,
} from "../src/lib/live-follow-page.ts";

const NODE = { kind: "page" as const, id: "pag_home00001" };
const AGENT = "agk_claude0001";
const PERSON = "user_ada000001";
const hash = "a".repeat(64);
const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;

function here(
  id: string,
  at: Partial<LivePresence["at"]> = {},
  kind: LivePresence["actor"]["kind"] = "agent",
): LivePresence {
  return {
    actor: { kind, id, name: "Claude", color: "#8a3ffc" },
    at: { siteId: "site_1", node: NODE, ...at },
    activity: "editing",
    since: "2026-12-11T10:00:00.000Z",
  } as LivePresence;
}

function claim(actorId: string, scope: Partial<LivePresence["at"]>[]): LiveClaim {
  return {
    id: "clm_claim00001",
    actor: { kind: "agent", id: actorId, name: "x", color: "#000000" },
    scope: scope.map((s) => ({ siteId: "site_1", node: NODE, ...s })),
    intent: "Edit",
    mode: "soft",
    expiresAt: "2026-12-11T11:00:00.000Z",
    fence: { rev: 1 },
  } as LiveClaim;
}

const block = (n: number, stamp?: { by: string; at?: string }): BodyBlock => ({
  id: blk(n),
  hash,
  ...(stamp ? { by: { kind: "agent", id: stamp.by }, ...(stamp.at ? { at: stamp.at } : {}) } : {}),
});

/** A hero, a rich text with blocks 0–2, an image, a rich text with blocks 3–4. */
function sections(stamps: Record<number, { by: string; at?: string }> = {}): Section[] {
  return [
    { id: "sec_hero00001", kind: "hero", heading: "Hi" },
    {
      id: "sec_text00001",
      kind: "richText",
      format: "markdown",
      body: "a\n\nb\n\nc",
      blocks: [0, 1, 2].map((n) => block(n, stamps[n])),
    },
    { id: "sec_image0001", kind: "image", image: { src: "/a.png", alt: "" } },
    {
      id: "sec_text00002",
      kind: "richText",
      format: "markdown",
      body: "d\n\ne",
      blocks: [3, 4].map((n) => block(n, stamps[n])),
    },
  ] as Section[];
}

const rich = (blocks: number): EditorShape => ({ mode: "rich", blocks });
const EDITORS: Record<number, EditorShape> = { 1: rich(3), 3: rich(2) };

function input(over: Partial<PageFollowInput> = {}): PageFollowInput {
  return {
    presence: [],
    claims: [],
    sections: sections(),
    editor: (i) => EDITORS[i],
    ...over,
  };
}

describe("pageFollowTarget", () => {
  it("reveals a presence block in the section that holds it, by place", () => {
    const i = input({ presence: [here(AGENT, { field: "sections", block: blk(4) })] });
    expect(pageFollowTarget(AGENT, i)).toEqual({
      kind: "block",
      section: 3,
      sectionId: "sec_text00002",
      index: 1,
    });
  });

  it("finds a live section's block by id as well", () => {
    const i = input({
      presence: [here(AGENT, { block: blk(1) })],
      liveSections: new Set(["sec_text00001"]),
      editor: (n) => (n === 1 ? rich(5) : undefined),
    });
    expect(pageFollowTarget(AGENT, i)).toEqual({
      kind: "block",
      section: 1,
      sectionId: "sec_text00001",
      blockId: blk(1),
    });
  });

  it("goes to the block's section when the editor cannot place it", () => {
    for (const shape of [rich(4), { mode: "markdown" as const, blocks: 0 }, undefined]) {
      const i = input({
        presence: [here(AGENT, { block: blk(0) })],
        editor: (n) => (n === 1 ? shape : undefined),
      });
      expect(pageFollowTarget(AGENT, i)).toEqual({ kind: "section", section: 1 });
    }
  });

  it("takes a presence pointer to its section, after the presence's own block", () => {
    const pointer = here(AGENT, { pointer: "/sections/2/image/alt" });
    expect(pageFollowTarget(AGENT, input({ presence: [pointer] }))).toEqual({
      kind: "section",
      section: 2,
    });
    const both = here(AGENT, { block: blk(3), pointer: "/sections/0" });
    expect(pageFollowTarget(AGENT, input({ presence: [both] }))).toMatchObject({
      kind: "block",
      section: 3,
    });
  });

  it("skips a block no section holds and a pointer past the last section", () => {
    const i = input({
      presence: [here(AGENT, { block: "blk_unknown0001", pointer: "/sections/9" })],
      claims: [claim(AGENT, [{ pointer: "/sections/0" }])],
    });
    expect(pageCandidates(AGENT, i)).toEqual([
      { block: "blk_unknown0001" },
      { pointer: "/sections/9" },
      { pointer: "/sections/0" },
    ]);
    expect(pageFollowTarget(AGENT, i)).toEqual({ kind: "section", section: 0 });
  });

  it("takes pointers to the title, path and SEO fields when they are on screen", () => {
    const at = (pointer: string, hasField = (_: string) => true) =>
      pageFollowTarget(AGENT, input({ presence: [here(AGENT, { pointer })], hasField }));
    expect(at("/title")).toEqual({ kind: "field", field: "title" });
    expect(at("/path")).toEqual({ kind: "field", field: "path" });
    expect(at("/seo/description")).toEqual({ kind: "field", field: "seo.description" });
    expect(at("/seo")).toEqual({ kind: "field", field: "seo" });
    expect(at("/seo/description", () => false)).toBeUndefined();
    expect(at("/locale")).toBeUndefined();
  });

  it("then a claim's block, then the latest stamped block, then the presence field", () => {
    const claimed = input({
      presence: [here(AGENT, { field: "title" })],
      claims: [claim(AGENT, [{ block: blk(2) }]), claim("agk_other00001", [{ block: blk(0) }])],
      sections: sections({ 4: { by: AGENT, at: "2026-12-11T10:05:00.000Z" } }),
    });
    expect(pageFollowTarget(AGENT, claimed)).toMatchObject({ kind: "block", index: 2 });

    const stamped = input({
      presence: [here(AGENT, { field: "title" })],
      sections: sections({
        0: { by: AGENT, at: "2026-12-11T10:01:00.000Z" },
        4: { by: AGENT, at: "2026-12-11T10:05:00.000Z" },
      }),
    });
    expect(pageFollowTarget(AGENT, stamped)).toEqual({
      kind: "block",
      section: 3,
      sectionId: "sec_text00002",
      index: 1,
    });

    expect(pageFollowTarget(AGENT, input({ presence: [here(AGENT, { field: "title" })] }))).toEqual(
      { kind: "field", field: "title" },
    );
  });

  it("never takes `sections` as a field, nor a field that is not on screen", () => {
    expect(
      pageFollowTarget(AGENT, input({ presence: [here(AGENT, { field: "sections" })] })),
    ).toBeUndefined();
    const off = input({ presence: [here(AGENT, { field: "path" })], hasField: () => false });
    expect(pageFollowTarget(AGENT, off)).toBeUndefined();
  });

  it("never follows a person, nor an agent the room no longer shows", () => {
    const person = input({ presence: [here(PERSON, { pointer: "/sections/0" }, "human")] });
    expect(pageFollowTarget(PERSON, person)).toBeUndefined();
    const gone = input({
      claims: [claim(AGENT, [{ pointer: "/sections/0" }])],
      sections: sections({ 0: { by: AGENT } }),
    });
    expect(pageCandidates(AGENT, gone)).toEqual([]);
    expect(pageFollowTarget(AGENT, gone)).toBeUndefined();
  });
});
