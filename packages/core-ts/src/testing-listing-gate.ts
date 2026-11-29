/**
 * RFC-0045 "Amended in 8" (rollout step 8.0), beside `testing-gates-fields.ts`: the
 * `list_field_type` refusal and the one gate for step 8 (`reference_listings_unsupported`).
 *
 * - A type no listing can filter by (a repeater; a reference until 8a gives it operators) cannot
 *   be newly listed, by a site write or by a type change of a listed field; one a site listed
 *   before stays through unrelated writes.
 * - A `contentList` section whose `where` names a reference field needs a renderer at
 *   `fields: 3`; an older one gets the deploy refusal before any query check.
 * - A bundle (import, push, pull, restore) whose working site or a snapshot's site body lists a
 *   reference needs `fields: 3` too, with no grandfathering, as `expiry` needs `gates: 2`.
 */
import type {
  Actor,
  CollectionSettings,
  FieldDefinition,
  Page,
  Section,
  Site,
} from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { GATES_ENFORCED } from "./availability.ts";
import { InvariantError } from "./errors.ts";
import { runFieldOperation } from "./fields-operations/index.ts";
import { canonicalJson, nodeHash } from "./hash.ts";
import type { FieldTypeSupport } from "./references/definitions.ts";
import { SiteGraphStore } from "./store.ts";
import { exportSite, importSite } from "./sync.ts";

const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const L = (label: string) => ({ en: { label } });
const VENUE = {
  key: "venue",
  type: "reference",
  labels: L("Venue"),
  localized: false,
  collections: ["places"],
} as FieldDefinition;
const SPEAKERS = {
  key: "speakers",
  type: "repeater",
  labels: L("Speakers"),
  localized: false,
  fields: [{ key: "name", type: "text", labels: L("Name") }],
} as FieldDefinition;
const HOST = { key: "host", type: "text", labels: L("Host"), localized: false } as FieldDefinition;
const CITY = { key: "city", type: "text", labels: L("City"), localized: false } as FieldDefinition;

/** A renderer at `fields: 2`: the types, not step 8. */
const TYPES_ONLY: FieldTypeSupport = { supported: (_id, version = 2) => version <= 2 };
const YES: FieldTypeSupport = { supported: () => true };

async function refusal(p: Promise<unknown>): Promise<{ code: string; paths: string[] }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof InvariantError)) throw e;
    const issues = (e.details.issues ?? []) as { path: string }[];
    return { code: e.code, paths: issues.map((i) => i.path) };
  }
  return { code: "ok", paths: [] };
}

export function listingGateCases(storage: () => { sql: SqlDriver; blobs: BlobStore }): void {
  describe("RFC-0045 Amended in 8: list_field_type and the step-8 gate", () => {
    let n = 0;
    const open = (fieldTypes: FieldTypeSupport = YES) =>
      new SiteGraphStore({ ...storage(), gates: GATES_ENFORCED, fieldTypes });
    const fresh = async (s: Site) => (await open().getSite(s.id)) as Site;
    const EVENTS: CollectionSettings = { fields: [VENUE, SPEAKERS, HOST, CITY] };

    async function site(): Promise<Site> {
      n++;
      const store = open();
      const project = await store.createProject({
        name: "Listing gate",
        slug: `listing-gate-${n}`,
        ownerId: human.id,
        siteIds: [],
      });
      return store.createSite({
        projectId: project.id,
        name: "Listing gate",
        slug: `listing-gate-site-${n}`,
        defaultLocale: "en",
        locales: ["en", "tr"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
        collections: { events: EVENTS, places: {} },
      });
    }
    const withListFields = (s: Site, listFields: string[], extra: CollectionSettings = {}): Site =>
      ({
        ...s,
        collections: {
          ...s.collections,
          events: { ...s.collections?.events, ...extra, listFields },
        },
      }) as unknown as Site;
    /** What a site listed before step 8: written below the store, body and hash together. */
    async function grandfather(s: Site, listFields: string[]): Promise<Site> {
      const body = withListFields(await fresh(s), listFields);
      await storage().sql.run("UPDATE nodes SET body = ?, hash = ? WHERE id = ?", [
        canonicalJson(body),
        await nodeHash(body),
        s.id,
      ]);
      return fresh(s);
    }
    const list = (where: unknown): Section =>
      ({
        id: "sec_venue000001",
        kind: "contentList",
        collection: "events",
        limit: 10,
        sort: "newest",
        where,
      }) as Section;
    const page = (s: Site, sections: Section[]) =>
      ({
        siteId: s.id,
        path: `/listing-gate-${n}`,
        locale: "en",
        title: "Events",
        status: "draft",
        sections,
      }) as unknown as Page;

    it("a repeater cannot be newly listed; a reference can, where the renderer reads fields: 3 (8a)", async () => {
      const s = await site();
      const repeater = await refusal(
        open().updateSite(withListFields(await fresh(s), ["city", "speakers"])),
      );
      expect(repeater).toEqual({
        code: "list_field_type",
        paths: ["collections/events/listFields/1"],
      });
      // a renderer at fields: 2 (or none): the gate refuses the new reference listing
      expect(
        await refusal(
          open(TYPES_ONLY).updateSite(withListFields(await fresh(s), ["city", "venue"])),
        ),
      ).toEqual({
        code: "reference_listings_unsupported",
        paths: ["collections/events/listFields/1"],
      });
      expect(
        (await refusal(open().updateSite(withListFields(await fresh(s), ["city", "venue"])))).code,
      ).toBe("ok");
    });

    it("a field listed before step 8 stays through unrelated writes, and comes off like any other", async () => {
      const s = await grandfather(await site(), ["speakers", "venue", "city"]);
      // another collection's settings change: the stored listing is not refused
      const other = {
        ...s,
        collections: { ...s.collections, places: { fields: [CITY] } },
      } as Site;
      expect((await refusal(open(TYPES_ONLY).updateSite(other))).code).toBe("ok");
      // reordering keeps them (same key, same type)
      const reordered = withListFields(await fresh(s), ["city", "venue", "speakers"]);
      expect((await refusal(open(TYPES_ONLY).updateSite(reordered))).code).toBe("ok");
      // removing them is allowed; listing one again is not
      const removed = withListFields(await fresh(s), ["city"]);
      expect((await refusal(open().updateSite(removed))).code).toBe("ok");
      const again = withListFields(await fresh(s), ["city", "speakers"]);
      expect((await refusal(open().updateSite(again))).code).toBe("list_field_type");
    });

    it("a listed field retyped: into a repeater is list_field_type, into a reference needs fields: 3", async () => {
      const s = await site();
      await open().updateSite(withListFields(await fresh(s), ["host"]));
      const retype = (store: SiteGraphStore, to: Record<string, unknown>) =>
        refusal(
          runFieldOperation(
            store,
            s.id,
            { op: "change_field_type", collection: "events", key: "host", ...to } as never,
            { actor: human, dryRun: true },
          ),
        );
      const toReference = { type: "reference", collections: ["places"] };
      const toRepeater = {
        type: "repeater",
        subFields: [{ key: "name", type: "text", labels: L("Name") }],
      };
      expect((await retype(open(), toRepeater)).code).toBe("list_field_type");
      expect((await retype(open(TYPES_ONLY), toReference)).code).toBe(
        "reference_listings_unsupported",
      );
      expect((await retype(open(), toReference)).code).toBe("ok");
    });

    it("a section condition on a reference needs fields: 3, before any other query check", async () => {
      const s = await grandfather(await site(), ["venue"]);
      const where = [{ field: "venue", op: "eq", value: "entry_01HZX8K3QPLACE" }];
      for (const store of [open(TYPES_ONLY), open({ supported: () => false })]) {
        const created = await refusal(store.createPage(await fresh(s), page(s, [list(where)])));
        expect(created).toEqual({
          code: "reference_listings_unsupported",
          paths: ["sections/0/where/0/field"],
        });
      }
      // a renderer at 3: the condition is a query like any other (8a)
      const r = await refusal(open().createPage(await fresh(s), page(s, [list(where)])));
      expect(r.code).toBe("ok");
      // an update that adds the condition is refused the same way; one that keeps it is not checked
      const { page: plain } = await open().createPage(await fresh(s), {
        ...page(s, [list(undefined)]),
        path: `/listing-gate-${n}-plain`,
      });
      const updated = await refusal(
        open(TYPES_ONLY).updatePage({ ...plain, sections: [list(where)] }),
      );
      expect(updated.code).toBe("reference_listings_unsupported");
      expect(
        (await refusal(open(TYPES_ONLY).updatePage({ ...plain, title: "Events!" }))).code,
      ).toBe("ok");
    });

    it("8a: a section's reference condition stores group ids (a member's id reads as its group's)", async () => {
      const s = await site();
      await open().updateSite(withListFields(await fresh(s), ["venue"]));
      const made = (over: Record<string, unknown>) =>
        open().createContentEntry({
          siteId: s.id,
          collection: "places",
          slug: `hall-${n}`,
          locale: "en",
          status: "published",
          title: "Hall",
          body: { format: "markdown", value: "Body" },
          fields: {},
          tags: [],
          author: human,
          ...over,
        } as never);
      const hall = await made({});
      const tr = await made({
        locale: "tr",
        title: "Salon",
        translation: {
          group: hall.id,
          method: "human",
          source: {
            id: hall.id,
            locale: "en",
            rev: hall.rev,
            hash: (
              await storage().sql.get<{ hash: string }>("SELECT hash FROM nodes WHERE id = ?", [
                hall.id,
              ])
            )?.hash,
          },
        },
      });
      const where = [{ field: "venue", op: "in", values: [tr.id, hall.id] }];
      const { page: written } = await open().createPage(await fresh(s), page(s, [list(where)]));
      const stored = written.sections[0] as Extract<Section, { kind: "contentList" }>;
      expect(stored.where).toEqual([{ field: "venue", op: "in", values: [hall.id] }]);
    });

    it("bundles: a reference list field in the working site or a snapshot's site needs fields: 3", async () => {
      const s = await grandfather(await site(), ["venue", "city"]);
      const bundle = await exportSite(storage(), s.id);
      for (const fieldTypes of [TYPES_ONLY, undefined]) {
        const r = await refusal(importSite(storage(), bundle, { mode: "replace", fieldTypes }));
        expect(r.code, fieldTypes ? "fields: 2" : "no capability").toBe(
          fieldTypes ? "reference_listings_unsupported" : "fields_unsupported",
        );
      }
      expect(
        (await refusal(importSite(storage(), bundle, { mode: "replace", fieldTypes: YES }))).code,
      ).toBe("ok");
      // the listing only in a snapshot: the working site no longer lists it
      const snap = await open().createSnapshot(s.id, { actor: human, reason: "manual" });
      await open().updateSite(withListFields(await fresh(s), ["city"]));
      const later = await exportSite(storage(), s.id);
      // new to the target, so its site body is checked (the target's own snapshots were accepted)
      await storage().sql.run("DELETE FROM snapshots WHERE id = ?", [snap.id]);
      const r = await refusal(
        importSite(storage(), later, { mode: "replace", fieldTypes: TYPES_ONLY }),
      );
      expect(r.code).toBe("reference_listings_unsupported");
      expect(r.paths[0]).toMatch(/^blobs\/[0-9a-f]{64}\/collections\/events\/listFields\/0$/);
      // a repeater listing in a bundle is kept (reported by `import --dry-run`, never refused)
      const t = await grandfather(await site(), ["speakers"]);
      const repeaters = await exportSite(storage(), t.id);
      expect(
        (
          await refusal(
            importSite(storage(), repeaters, { mode: "replace", fieldTypes: TYPES_ONLY }),
          )
        ).code,
      ).toBe("ok");
    });
  });
}
