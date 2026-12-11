/**
 * #702: the writer of an outside write a room's refused checkpoint meets, from the stored node's
 * block stamps (`live-room-outside.ts`).
 */
import type { Actor, BodyBlock, ContentEntry, Page } from "@cloudhal/core-contracts";
import { STORE_ACTOR } from "@cloudhal/core-ts";
import { describe, expect, it } from "vitest";
import { outsideWriter } from "../src/live-room-outside.ts";

const OLIVE: Actor = { kind: "human", id: "user_outside0001", name: "Olive" };
const BEN: Actor = { kind: "human", id: "user_outside0002", name: "Ben" };
const ADA: Actor = { kind: "human", id: "user_outside0003", name: "Ada" };
const hash = (c: string) => c.repeat(64);

const block = (id: string, h: string, stamp?: Partial<BodyBlock>): BodyBlock => ({
  id: `blk_${id.padEnd(8, "0")}`,
  hash: hash(h),
  ...stamp,
});

const entry = (blocks: BodyBlock[]) =>
  ({ body: { format: "markdown", value: "", blocks } }) as unknown as ContentEntry;

describe("outsideWriter (#702)", () => {
  const one = block("one", "a", { by: ADA, via: "live", at: "2026-12-09T15:00:00.000Z" });
  const two = block("two", "b", { by: ADA, via: "studio", at: "2026-12-09T15:00:00.000Z" });

  it("names the newest stamp among the blocks the write changed", () => {
    const after = entry([
      one,
      block("two", "c", { by: BEN, via: "studio", at: "2026-12-09T15:00:01.000Z" }),
      block("new", "d", { by: OLIVE, via: "api", at: "2026-12-09T15:00:02.000Z" }),
    ]);
    expect(outsideWriter(entry([one, two]), after)).toEqual({ actor: OLIVE, via: "api" });
  });

  it("never takes a block the room's own checkpoint stamped (`live`), nor an unchanged one", () => {
    const after = entry([
      block("one", "e", { by: ADA, via: "live", at: "2026-12-09T15:00:09.000Z" }),
      two,
    ]);
    expect(outsideWriter(entry([one, two]), after)).toEqual({ actor: STORE_ACTOR, via: "api" });
  });

  it("is the store's when no stamped block changed (a deletion)", () => {
    expect(outsideWriter(entry([one, two]), entry([one]))).toEqual({
      actor: STORE_ACTOR,
      via: "api",
    });
  });

  it("reads a page's markdown sections", () => {
    const page = (blocks: BodyBlock[]) =>
      ({
        sections: [{ id: "sec_1", kind: "richText", format: "markdown", body: "", blocks }],
      }) as unknown as Page;
    const after = page([
      block("two", "f", { by: BEN, via: "mcp", at: "2026-12-09T15:00:03.000Z" }),
    ]);
    expect(outsideWriter(page([two]), after)).toEqual({ actor: BEN, via: "mcp" });
  });
});
