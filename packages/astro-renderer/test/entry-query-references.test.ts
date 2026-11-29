/**
 * RFC-0045 step 8a on the renderer: `evaluateEntryQuery` (both sources and previews run it) filters
 * by a listed reference field's group ids, reads a member's own id as its group's, and gives a
 * translation the non-localized reference its original holds.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { evaluateEntryQuery } from "../src/entry-query.ts";

const L = { en: { label: "x" } };
const HALL = "entry_01HZX8K3QHALL01";
const HALL_TR = "entry_01HZX8K3QHALLTR";
const ANNEX = "entry_01HZX8K3QANNEX1";

const site = {
  id: "site_01HZX8K3Q9AB",
  defaultLocale: "en",
  locales: ["en", "tr"],
  collections: {
    places: {},
    events: {
      fields: [
        { key: "venue", type: "reference", labels: L, localized: false, collections: ["places"] },
        {
          key: "hosts",
          type: "reference",
          labels: L,
          localized: false,
          collections: ["places"],
          multiple: true,
        },
      ],
      listFields: ["venue", "hosts"],
    },
  },
} as unknown as Site;

const entry = (id: string, over: Partial<ContentEntry>): ContentEntry =>
  ({
    id,
    siteId: site.id,
    collection: "events",
    slug: id,
    locale: "en",
    status: "published",
    title: id,
    fields: {},
    createdAt: "2026-11-01T00:00:00.000Z",
    publishedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  }) as ContentEntry;

const hall = entry(HALL, { collection: "places" });
const hallTr = entry(HALL_TR, {
  collection: "places",
  locale: "tr",
  translation: { group: HALL, method: "human" },
});
const launch = entry("entry_01HZX8K3QLAUNCH", { fields: { venue: HALL, hosts: [HALL, ANNEX] } });
const launchTr = entry("entry_01HZX8K3QLAUNTR", {
  locale: "tr",
  translation: { group: launch.id, method: "human" },
});
const other = entry("entry_01HZX8K3QOTHER1", { fields: { venue: ANNEX } });
const all = [hall, hallTr, launch, launchTr, other];

const ids = (where: unknown, locale?: string) =>
  evaluateEntryQuery({
    site,
    candidates: all.filter((e) => e.collection === "events" && (!locale || e.locale === locale)),
    published: all,
    taxonomies: [],
    terms: [],
    query: { collection: "events", where: where as never, limit: 100 },
    now: Date.parse("2026-11-29T00:00:00Z"),
  }).entries.map((e) => e.id);

describe("evaluateEntryQuery by reference (RFC-0045 step 8a)", () => {
  it("filters by group id, and a translation by its original's non-localized value", () => {
    expect(ids([{ field: "venue", op: "eq", value: HALL }]).sort()).toEqual(
      [launch.id, launchTr.id].sort(),
    );
    expect(ids([{ field: "venue", op: "eq", value: HALL }], "tr")).toEqual([launchTr.id]);
    expect(ids([{ field: "venue", op: "ne", value: HALL }])).toEqual([other.id]);
    expect(ids([{ field: "hosts", op: "eq", value: ANNEX }], "en")).toEqual([launch.id]);
    expect(ids([{ field: "hosts", op: "unset" }], "en")).toEqual([other.id]);
  });

  it("reads a member's own id as its group's, and an unknown id matches nothing", () => {
    expect(ids([{ field: "venue", op: "eq", value: HALL_TR }], "en")).toEqual([launch.id]);
    expect(ids([{ field: "venue", op: "in", values: [HALL_TR, HALL] }], "en")).toEqual([launch.id]);
    expect(ids([{ field: "venue", op: "eq", value: "entry_01HZX8K3QNOWHERE" }])).toEqual([]);
  });
});
