/**
 * RFC-0045 step 8c in the store, beside the property suite's random comparisons: one-hop
 * conditions (`venue.city`) in `contentList` sections and `queryContentEntries`.
 *
 * - A section names them only through a listed, single-target reference and a listed field of
 *   its target, one hop; a renderer below `fields: 3` gets the deploy refusal.
 * - The fields they read are guarded like a section's own: unlisting or retyping the target's
 *   field, unlisting the reference or changing its target is `list_field_in_use`; a rename of
 *   either rewrites the condition.
 * - `queryContentEntries` answers them in the editor's view (archived members never match).
 */
import type {
  Actor,
  CollectionSettings,
  ContentEntry,
  FieldDefinition,
  Page,
  Section,
  Site,
} from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { GATES_ENFORCED } from "./availability.ts";
import { queryContentEntries } from "./entry-query.ts";
import { InvariantError } from "./errors.ts";
import { runFieldOperation } from "./fields-operations/index.ts";
import type { FieldTypeSupport } from "./references/definitions.ts";
import { SiteGraphStore } from "./store.ts";

const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const L = (label: string) => ({ en: { label } });
const text = (key: string) =>
  ({ key, type: "text", labels: L(key), localized: false }) as FieldDefinition;
const VENUE = {
  key: "venue",
  type: "reference",
  labels: L("Venue"),
  localized: false,
  collections: ["places"],
} as FieldDefinition;
const TYPES_ONLY: FieldTypeSupport = { supported: (_id, version = 2) => version <= 2 };
const YES: FieldTypeSupport = { supported: () => true };

async function outcome(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof InvariantError) return { code: e.code, message: e.message };
    throw e;
  }
  return { code: "ok", message: "" };
}

export function hopQueryCases(storage: () => { sql: SqlDriver; blobs: BlobStore }): void {
  describe("RFC-0045 step 8c: one-hop conditions in the store", () => {
    let n = 0;
    const open = (fieldTypes: FieldTypeSupport = YES) =>
      new SiteGraphStore({ ...storage(), gates: GATES_ENFORCED, fieldTypes });
    const fresh = async (s: Site) => (await open().getSite(s.id)) as Site;
    const PLACES: CollectionSettings = {
      fields: [text("city"), text("street")],
      listFields: ["city"],
    };
    const EVENTS: CollectionSettings = { fields: [VENUE, text("title2")], listFields: ["venue"] };

    async function site(): Promise<Site> {
      n++;
      const store = open();
      const project = await store.createProject({
        name: "Hops",
        slug: `hops-${n}`,
        ownerId: human.id,
        siteIds: [],
      });
      return store.createSite({
        projectId: project.id,
        name: "Hops",
        slug: `hops-site-${n}`,
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
        collections: { places: PLACES, events: EVENTS },
      });
    }
    const entry = (s: Site, collection: string, over: Partial<ContentEntry> = {}) =>
      open().createContentEntry({
        siteId: s.id,
        collection,
        slug: `${collection}-${Math.random().toString(36).slice(2, 8)}`,
        locale: "en",
        status: "published",
        title: collection,
        body: { format: "markdown", value: "Body" },
        fields: {},
        tags: [],
        author: human,
        ...over,
      } as never) as Promise<ContentEntry>;
    const list = (where: unknown): Section =>
      ({
        id: "sec_hop00000001",
        kind: "contentList",
        collection: "events",
        limit: 10,
        sort: "newest",
        where,
      }) as Section;
    const page = (s: Site, where: unknown) =>
      ({
        siteId: s.id,
        path: `/hops-${n}`,
        locale: "en",
        title: "Events",
        status: "draft",
        sections: [list(where)],
      }) as unknown as Page;
    const withCollections = (s: Site, collections: Site["collections"]) =>
      ({ ...s, collections: { ...s.collections, ...collections } }) as Site;

    it("sections take one hop through a listed single-target reference, at fields: 3", async () => {
      const s = await site();
      const ok = [{ field: "venue.city", op: "eq", value: "Istanbul" }];
      expect((await outcome(open(TYPES_ONLY).createPage(await fresh(s), page(s, ok)))).code).toBe(
        "reference_listings_unsupported",
      );
      for (const [field, why] of [
        ["venue.street", "not one of the collection's list fields"],
        ["title2.city", "not one of the collection's list fields"],
        // two hops (`venue.city.name`) are refused by the contract's pattern already
      ] as const) {
        const r = await outcome(open().createPage(await fresh(s), page(s, [{ field, op: "set" }])));
        expect(r.code, field).toBe("invalid_query");
        expect(r.message, field).toContain(why);
      }
      const { page: written } = await open().createPage(await fresh(s), page(s, ok));
      expect((written.sections[0] as { where?: unknown }).where).toEqual(ok);
    });

    it("guards and renames the fields a section reads through a hop", async () => {
      const s = await site();
      await open().createPage(
        await fresh(s),
        page(s, [{ field: "venue.city", op: "eq", value: "Istanbul" }]),
      );
      // unlisting the target's field, or the reference, or changing the reference's target
      const unlistCity = withCollections(await fresh(s), {
        places: { ...PLACES, listFields: undefined } as never,
      });
      expect((await outcome(open().updateSite(unlistCity))).code).toBe("list_field_in_use");
      const unlistVenue = withCollections(await fresh(s), {
        events: { ...EVENTS, listFields: undefined } as never,
      });
      expect((await outcome(open().updateSite(unlistVenue))).code).toBe("list_field_in_use");
      const halls = withCollections(await fresh(s), {
        halls: { fields: [text("city")], listFields: ["city"] },
        events: {
          ...EVENTS,
          fields: [{ ...VENUE, collections: ["halls"] }, text("title2")],
        } as never,
      });
      expect((await outcome(open().updateSite(halls))).code).toBe("list_field_in_use");
      // removing or retyping the target's field
      const op = (o: Record<string, unknown>, dryRun = true) =>
        outcome(
          runFieldOperation(open(), s.id, { collection: "places", ...o } as never, {
            actor: human,
            dryRun,
          }),
        );
      expect((await op({ op: "remove_field", key: "city" })).code).toBe("list_field_in_use");
      expect((await op({ op: "change_field_type", key: "city", type: "richText" })).code).toBe(
        "list_field_in_use",
      );
      // a rename of the target's field, then of the reference, rewrites the condition
      expect((await op({ op: "rename_field", from: "city", to: "town" }, false)).code).toBe("ok");
      const after = async () =>
        (
          (await open().listPages(s.id))[0]?.sections[0] as
            | { where?: { field: string }[] }
            | undefined
        )?.where?.[0]?.field;
      expect(await after()).toBe("venue.town");
      const r = await outcome(
        runFieldOperation(
          open(),
          s.id,
          { op: "rename_field", collection: "events", from: "venue", to: "place" },
          { actor: human },
        ),
      );
      expect(r.code).toBe("ok");
      expect(await after()).toBe("place.town");
    });

    it("queryContentEntries reads the editor's view: an archived venue never matches", async () => {
      const s = await site();
      const hall = await entry(s, "places", { fields: { city: "Istanbul" } });
      const annex = await entry(s, "places", { fields: { city: "Ankara" } });
      const launch = await entry(s, "events", { fields: { venue: hall.id } });
      const other = await entry(s, "events", { fields: { venue: annex.id } });
      await entry(s, "events", {});
      const ids = async (where: unknown) =>
        (
          await queryContentEntries(open(), s.id, {
            collection: "events",
            where: where as never,
            now: Date.now(),
          })
        ).entries.map((e) => e.id);
      expect(await ids([{ field: "venue.city", op: "eq", value: "Istanbul" }])).toEqual([
        launch.id,
      ]);
      expect((await ids([{ field: "venue.city", op: "set" }])).sort()).toEqual(
        [launch.id, other.id].sort(),
      );
      // a draft venue still counts for the editor; an archived one does not, unset included
      await open().updateContentEntry({
        ...((await open().getContentEntry(hall.id)) as ContentEntry),
        status: "draft",
      });
      expect(await ids([{ field: "venue.city", op: "eq", value: "Istanbul" }])).toEqual([
        launch.id,
      ]);
      await open().updateContentEntry({
        ...((await open().getContentEntry(hall.id)) as ContentEntry),
        status: "archived",
      });
      expect(await ids([{ field: "venue.city", op: "eq", value: "Istanbul" }])).toEqual([]);
      expect(await ids([{ field: "venue.city", op: "unset" }])).toEqual([]);
    });
  });
}
