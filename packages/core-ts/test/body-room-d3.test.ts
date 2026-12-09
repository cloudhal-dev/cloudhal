/**
 * RFC-0058 phase D3's pieces of the body authority a room uses: the per-op check of a changed
 * body (`bodyOpChecker`, the store writer's rules as one synchronous call), naming blocks after a
 * checkpoint (`nameSteps` with carried provenance), an outside write's stored body (`storedAs`),
 * a room woken on the document it kept, and a fresh version count per authority.
 */
import type { Actor, BodyBlock } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { createBlockRegistry } from "../src/blocks.ts";
import {
  freshBodyVersion,
  loadBodyAuthority,
  nameSteps,
  stepsFromJSON,
} from "../src/body-doc/index.ts";
import { bodyOpChecker } from "../src/store/body-op-check.ts";

const ADA: Actor = { kind: "human", id: "usr_ada00001" };
const ids = (n: number) => Array.from({ length: n }, (_, i) => `blk_${String(i).padStart(8, "0")}`);
const index = (n: number, by?: Actor): BodyBlock[] =>
  ids(n).map((id) => ({ id, hash: "0".repeat(64), ...(by ? { by, via: "studio" as const } : {}) }));
const typing = (pos: number, text: string) =>
  stepsFromJSON([
    { stepType: "replace", from: pos, to: pos, slice: { content: [{ type: "text", text }] } },
  ]);
const batch = (version: number, steps: ReturnType<typeof typing>, batchId: string) => ({
  version,
  steps: steps.map((s) => s.toJSON()),
  clientId: "c",
  batchId,
});

describe("bodyOpChecker", () => {
  const check = () => bodyOpChecker({ blocks: createBlockRegistry() }, { siteId: "site_1" });

  it("passes plain text and refuses a directive the catalog does not know", async () => {
    const c = await check();
    expect(c({ next: "Hello.", before: "Hi.", stored: "Hi.\n", formsWrite: false })).toBe(
      undefined,
    );
    expect(c({ next: "::nope", before: "", stored: "Hi.\n", formsWrite: false })).toMatchObject({
      code: "unknown_component",
    });
  });

  it("treats an unchanged change as nothing to check", async () => {
    const c = await check();
    expect(c({ next: "::nope", before: "::nope", stored: "", formsWrite: false })).toBe(undefined);
  });
});

describe("naming blocks after a checkpoint", () => {
  it("gives the stored ids to the document's non-empty blocks, keeping their provenance", () => {
    const authority = loadBodyAuthority({ markdown: "One.\n\nTwo.\n", blocks: index(2, ADA) });
    // A new block between the two, typed by someone: no id until a checkpoint stores it.
    const add = stepsFromJSON([
      {
        stepType: "replace",
        from: 6,
        to: 6,
        slice: { content: [{ type: "paragraph", content: [{ type: "text", text: "New." }] }] },
      },
    ]);
    authority.receive(batch(0, add, "b1"), { actor: { kind: "human", id: "usr_bea00001" } });
    const cp = authority.checkpoint();
    expect(cp.blocks?.map((b) => b.id)).toEqual([ids(2)[0], null, ids(2)[1]]);
    const stored = ["blk_00000000", "blk_newblock1", "blk_00000001"];
    const steps = nameSteps(authority.doc, stored, (b) => authority.markdownOf(b));
    expect(steps).toHaveLength(1);
    const answer = authority.receive(
      { ...batch(authority.version, [], "name"), steps: steps.map((s) => s.toJSON()) },
      { actor: ADA, external: true, carry: true },
    );
    expect(answer).toMatchObject({ kind: "accepted", refused: 0 });
    const named = authority.checkpoint();
    expect(named.blocks?.map((b) => b.id)).toEqual(stored);
    // The named block is still Bea's: naming changes no one's text.
    expect(named.blocks?.[1]?.by?.id).toBe("usr_bea00001");
    // Counts that differ name nothing.
    expect(nameSteps(authority.doc, ["blk_00000000"], (b) => authority.markdownOf(b))).toEqual([]);
  });
});

describe("waking on a kept document", () => {
  it("loads the document a checkpoint kept, with the index's provenance on its non-empty blocks", () => {
    const first = loadBodyAuthority({ markdown: "One.\n", blocks: index(1, ADA) });
    // An empty paragraph at the end: a checkpoint never writes it.
    const empty = stepsFromJSON([
      { stepType: "replace", from: 6, to: 6, slice: { content: [{ type: "paragraph" }] } },
    ]);
    first.receive(batch(0, empty, "e1"), { actor: ADA });
    const cp = first.checkpoint();
    expect(cp.markdown).toBe("One.\n");
    const woken = loadBodyAuthority({
      markdown: cp.markdown,
      blocks: index(1, ADA),
      doc: first.doc.toJSON(),
      version: 100,
    });
    expect(woken.doc.childCount).toBe(2);
    // A batch logged after the checkpoint, made on the document (not on the markdown's parse).
    woken.restore([{ ...batch(100, typing(7, "x"), "t1"), actor: ADA }]);
    expect(woken.checkpoint().markdown).toBe("One.\n\nx\n");
  });
});

describe("storedAs and fresh versions", () => {
  it("compares the next checkpoint against the body the store now holds", () => {
    const authority = loadBodyAuthority({ markdown: "One.\n" });
    authority.storedAs("One.\n\nTwo.\n");
    expect(authority.stored().markdown).toBe("One.\n\nTwo.\n");
  });

  it("counts each authority's versions from the clock, so an older copy's clients resync", () => {
    expect(freshBodyVersion(1_000)).toBe(64_000);
    const earlier = loadBodyAuthority({ markdown: "One.\n", version: freshBodyVersion(1_000) });
    const later = loadBodyAuthority({ markdown: "One.\n", version: freshBodyVersion(2_000) });
    expect(later.since(earlier.version)).toBeUndefined();
  });
});
