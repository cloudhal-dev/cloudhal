/**
 * RFC-0045 step 8a on the renderer: `evaluateEntryQuery` (both sources and previews run it) filters
 * by a listed reference field's group ids, reads a member's own id as its group's, and gives a
 * translation the non-localized reference its original holds.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { evaluateEntryQuery, withHopMembers } from "../src/entry-query.ts";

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

describe("one-hop conditions on the renderer (RFC-0045 step 8c)", () => {
  const withCity = {
    ...site,
    collections: {
      ...site.collections,
      places: {
        fields: [
          { key: "city", type: "text", labels: L, localized: true },
          { key: "size", type: "number", labels: L, localized: false },
        ],
        listFields: ["city", "size"],
      },
    },
  } as unknown as Site;
  const hall2 = { ...hall, fields: { city: "Istanbul", size: 500 } };
  const hallTr2 = { ...hallTr, fields: { city: "İstanbul" } };
  const annex = entry(ANNEX, { collection: "places", fields: { city: "Ankara", size: 50 } });
  const events = [launch, launchTr, other];
  /** A source that shows `shown` (this view's gates already applied). */
  const sourceOf = (shown: readonly ContentEntry[]) => ({
    groupMembers: async (groups: readonly string[]) =>
      new Map(groups.map((g) => [g, shown.filter((m) => (m.translation?.group ?? m.id) === g)])),
  });
  const run = async (
    where: unknown,
    opts: { locale?: string; shown?: readonly ContentEntry[]; theSite?: Site } = {},
  ) => {
    const theSite = opts.theSite ?? withCity;
    const input = await withHopMembers(sourceOf(opts.shown ?? [hall2, hallTr2, annex]), {
      site: theSite,
      candidates: events.filter((e) => e.locale === (opts.locale ?? "en")),
      published: [...events, hall2, hallTr2, annex],
      taxonomies: [],
      terms: [],
      query: { collection: "events", where: where as never, limit: 100 },
      now: Date.parse("2026-11-29T00:00:00Z"),
    });
    return evaluateEntryQuery(input).entries.map((e) => e.id);
  };

  it("reads the member in the entry's language; its non-localized values from the original", async () => {
    expect(await run([{ field: "venue.city", op: "eq", value: "Istanbul" }])).toEqual([launch.id]);
    expect(await run([{ field: "venue.city", op: "eq", value: "Ankara" }])).toEqual([other.id]);
    // the Turkish event reads the Turkish hall: its own city, the original's size
    const tr = { locale: "tr" };
    expect(await run([{ field: "venue.city", op: "eq", value: "İstanbul" }], tr)).toEqual([
      launchTr.id,
    ]);
    expect(await run([{ field: "venue.size", op: "gte", value: "100" }], tr)).toEqual([
      launchTr.id,
    ]);
    // a multiple reference matches when any of its targets does
    expect(await run([{ field: "hosts.city", op: "eq", value: "Ankara" }])).toEqual([launch.id]);
  });

  it("a target the view does not show matches nothing, ne included; the fallback reads the default language", async () => {
    const enOnly = [hall2, annex];
    expect(await run([{ field: "venue.size", op: "set" }], { shown: [annex] })).toEqual([other.id]);
    expect(await run([{ field: "venue.size", op: "ne", value: "7" }], { shown: [annex] })).toEqual([
      other.id,
    ]);
    // no Turkish hall: nothing under `none`, the English one under default-with-notice
    const tr = { locale: "tr", shown: enOnly };
    expect(await run([{ field: "venue.size", op: "set" }], tr)).toEqual([]);
    const fallback = {
      ...withCity,
      localization: { fallback: "default-with-notice" },
    } as unknown as Site;
    expect(await run([{ field: "venue.size", op: "set" }], { ...tr, theSite: fallback })).toEqual([
      launchTr.id,
    ]);
  });
});
