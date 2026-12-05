/** RFC-0051 §4: an entry's rich-text field values are judged too, top level and in repeater items. */
import type { ContentEntry, FieldDefinition } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { createBlockRegistry } from "../src/blocks.ts";
import { entryBrokenBlocks, markdownFieldValues } from "../src/broken-blocks/index.ts";
import { createCatalog } from "../src/surfaces/catalog/index.ts";
import { CATALOG_MIGRATIONS } from "../src/surfaces/catalog/removed.ts";

const defs = [
  { key: "summary", type: "richText", label: "Summary" },
  { key: "title2", type: "text", label: "Title" },
  {
    key: "talks",
    type: "repeater",
    label: "Talks",
    fields: [
      { key: "abstract", type: "richText", label: "Abstract" },
      { key: "room", type: "text", label: "Room" },
    ],
  },
] as unknown as FieldDefinition[];

const BAD = '::callout{tone="shouting"}';

describe("broken blocks in field values", () => {
  it("finds rich-text values by value path", () => {
    const fields = {
      summary: "Words",
      title2: BAD,
      talks: [{ abstract: "A", room: BAD }, "not an item", { abstract: BAD }],
    };
    expect(markdownFieldValues(defs, fields)).toEqual([
      ["fields/summary", "Words"],
      ["fields/talks/0/abstract", "A"],
      ["fields/talks/2/abstract", BAD],
    ]);
    expect(markdownFieldValues(defs, undefined)).toEqual([]);
  });

  it("lists a field value's drops as never migratable", () => {
    const entry = {
      id: "entry_01HZX8K3Q9E1",
      title: "Hello",
      collection: "posts",
      body: { format: "markdown", value: "Fine" },
      fields: { summary: BAD, talks: [{ abstract: BAD }] },
    } as unknown as ContentEntry;
    const judge = {
      catalog: createCatalog({ blocks: createBlockRegistry() }),
      version: "1.0",
      unconfirmed: false,
      tables: CATALOG_MIGRATIONS,
    };
    const site = { collections: { posts: { fields: defs } } } as never;
    expect(
      entryBrokenBlocks(entry, judge, site).map((b) => [b.where, b.reason, b.migratable]),
    ).toEqual([
      ["fields/summary", "props", false],
      ["fields/talks/0/abstract", "props", false],
    ]);
  });
});
