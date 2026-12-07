import type { LiveLocator } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  blocksOf,
  isBlockSized,
  nearestFree,
  overlaps,
  pointersOverlap,
  scopesOverlap,
} from "../src/live/index.ts";
import { at, block, SITE } from "./live-fixtures.ts";

const B1 = "blk_7Hq2LmN9";
const B2 = "blk_8Jr3MnP0";

const node = at();
const body = at({ field: "body" });
const title = at({ field: "title" });
const b1 = block(B1);
const b1Bare = at({ block: B1 });
const b2 = block(B2);
const b1Ptr = block(B1, { pointer: "/content/0" });
const b1Ptr2 = block(B1, { pointer: "/content/1" });
const sections = at({ field: "sections" });
const sec2 = at({ field: "sections", pointer: "/2" });
const sec2Props = at({ field: "sections", pointer: "/2/props/title" });
const sec20 = at({ field: "sections", pointer: "/20" });
const looseSec2 = at({ pointer: "/sections/2" });
const otherNode = { siteId: SITE, node: { kind: "page", id: "page_01J0ZZ99ZZ" } } as LiveLocator;
const tr = block(B1, { locale: "tr" });
const de = block(B1, { locale: "de" });

/** [a, b, overlap?] — RFC-0058 §6's overlap rules, symmetric. */
const MATRIX: [string, LiveLocator, LiveLocator, boolean][] = [
  ["node vs node", node, node, true],
  ["node vs block", node, b1, true],
  ["node vs field", node, title, true],
  ["node vs pointer", node, sec2Props, true],
  ["another node never", node, otherNode, false],
  ["field vs same field", title, title, true],
  ["field vs other field", title, at({ field: "summary" }), false],
  ["body vs its block", body, b1, true],
  ["body vs a bare block (a block is in body)", body, b1Bare, true],
  ["title vs a block", title, b1, false],
  ["block vs same block", b1, b1, true],
  ["block vs bare same block", b1, b1Bare, true],
  ["block vs other block", b1, b2, false],
  ["block vs pointer inside it", b1, b1Ptr, true],
  ["pointer vs sibling pointer in a block", b1Ptr, b1Ptr2, false],
  ["pointer inside other block", b1Ptr, b2, false],
  ["field vs pointer in it", sections, sec2, true],
  ["pointer prefix", sec2, sec2Props, true],
  ["pointer not a segment prefix", sec2, sec20, false],
  ["pointer vs sibling", sec2Props, sec20, false],
  ["field-less pointer vs a field (cannot tell: overlap)", looseSec2, title, true],
  ["field-less pointers by prefix", looseSec2, at({ pointer: "/sections/2/props" }), true],
  ["field-less pointers apart", looseSec2, at({ pointer: "/sections/3" }), false],
  ["different locales never", tr, de, false],
  ["a locale vs no locale", tr, b1, true],
];

describe("overlaps", () => {
  it.each(MATRIX)("%s", (_, a, b, expected) => {
    expect(overlaps(a, b)).toBe(expected);
    expect(overlaps(b, a)).toBe(expected);
  });

  it("ignores ranges", () => {
    expect(
      overlaps(
        block(B1, { range: { anchor: 0, head: 1 } }),
        block(B1, { range: { anchor: 9, head: 9 } }),
      ),
    ).toBe(true);
  });

  it("compares pointers at segment boundaries, the empty pointer being everything", () => {
    expect(pointersOverlap("", "/a")).toBe(true);
    expect(pointersOverlap("/a", "/a/b")).toBe(true);
    expect(pointersOverlap("/a", "/ab")).toBe(false);
  });

  it("checks scopes pairwise", () => {
    expect(scopesOverlap([b1, title], [b2, at({ field: "summary" })])).toBe(false);
    expect(scopesOverlap([b1, title], [b2, title])).toBe(true);
  });
});

describe("block counts", () => {
  it("counts distinct blocks and knows block-sized scopes", () => {
    expect(blocksOf([b1, b1Ptr, b2, title])).toEqual([B1, B2]);
    expect(isBlockSized([b1, b2, title, sec2])).toBe(true);
    expect(isBlockSized([b1, body])).toBe(false);
    expect(isBlockSized([node])).toBe(false);
    expect(isBlockSized([at({ field: "body", pointer: "" })])).toBe(false);
  });
});

describe("nearestFree", () => {
  const order = Array.from({ length: 8 }, (_, i) => block(`blk_near000${i}`));
  const taken = new Set(["blk_near0003", "blk_near0004", "blk_near0005"]);
  const isFree = (l: LiveLocator) => !taken.has(l.block ?? "");

  it("ranks free scopes by their distance to the wanted ones in document order", () => {
    const free = nearestFree([order[4] as LiveLocator], order, isFree, 3);
    expect(free.map((l) => l.block)).toEqual(["blk_near0002", "blk_near0006", "blk_near0001"]);
  });

  it("keeps document order when nothing wanted is among the candidates", () => {
    const free = nearestFree([title], order, isFree, 2);
    expect(free.map((l) => l.block)).toEqual(["blk_near0000", "blk_near0001"]);
  });
});
