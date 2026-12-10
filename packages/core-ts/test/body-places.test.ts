/**
 * RFC-0058 D6: `blockPlaces` answers which top-level block a viewport id names and which one a
 * document position falls in, for the room's caret filter.
 */
import { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { blockPlaces, bodyCodec, bodySchema, withBlockIds } from "../src/body-doc/index.ts";

const codec = bodyCodec();
const schema = bodySchema();

function docOf(markdown: string, ids?: string[]): PMNode {
  const loaded = codec.load(markdown);
  return PMNode.fromJSON(schema, ids ? withBlockIds(loaded.doc, ids) : loaded.doc);
}

describe("blockPlaces", () => {
  it("finds blocks by id and by position", () => {
    const ids = ["blk_aaaaaaaa", "blk_bbbbbbbb", "blk_cccccccc"];
    const doc = docOf("One.\n\nTwo two.\n\nThree.\n", ids);
    const places = blockPlaces(doc);
    expect(ids.map((id) => places.indexOf(id))).toEqual([0, 1, 2]);
    expect(places.indexOf("blk_zzzzzzzz")).toBeUndefined();
    const starts: number[] = [];
    doc.forEach((_, offset) => {
      starts.push(offset);
    });
    for (const [i, start] of starts.entries()) {
      expect(places.at(start)).toEqual({ index: i, id: ids[i] });
      expect(places.at(start + 1)).toEqual({ index: i, id: ids[i] });
    }
    // Before the first block is the first; past the end is the last.
    expect(places.at(-5)).toEqual({ index: 0, id: ids[0] });
    expect(places.at(doc.content.size + 10)).toEqual({ index: 2, id: ids[2] });
    expect(places.at(Number.NaN)).toBeUndefined();
  });

  it("gives a block without an id its index only", () => {
    const places = blockPlaces(docOf("One.\n\nTwo.\n"));
    expect(places.at(1)).toEqual({ index: 0 });
    expect(places.indexOf("blk_aaaaaaaa")).toBeUndefined();
  });
});
