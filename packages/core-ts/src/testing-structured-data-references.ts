/**
 * RFC-0045 step 8b in the store, beside `testing-listing-gate.ts`: a `ReferenceValueSource` is a
 * step-8 use (`reference_listings_unsupported` below `fields: 3`, for site writes and bundles), a
 * bundle carrying a source kind this version does not know is refused by the schema with a clear
 * message (what an admin from before 8b answers to `kind: "reference"`), and field operations on
 * the target collection's field see the presets that read it.
 */
import type {
  Actor,
  CollectionSettings,
  FieldDefinition,
  Site,
  StructuredDataPreset,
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
const text = (key: string) =>
  ({ key, type: "text", labels: L(key), localized: false }) as FieldDefinition;
const VENUE = {
  key: "venue",
  type: "reference",
  labels: L("Venue"),
  localized: false,
  collections: ["places"],
} as FieldDefinition;
const STARTS = {
  key: "startsAt",
  type: "datetime",
  labels: L("Starts"),
  localized: false,
} as FieldDefinition;
const PRESET: StructuredDataPreset = {
  type: "Event",
  properties: {
    startDate: { kind: "field", field: "startsAt" },
    "location.name": { kind: "reference", field: "venue", property: "title" },
    "location.address.addressLocality": { kind: "reference", field: "venue", targetField: "city" },
  },
};
const TYPES_ONLY: FieldTypeSupport = { supported: (_id, version = 2) => version <= 2 };
const YES: FieldTypeSupport = { supported: () => true };

async function outcome(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof InvariantError) return { code: e.code, message: e.message };
    if (e instanceof Error) return { code: "error", message: e.message };
    throw e;
  }
  return { code: "ok", message: "" };
}

export function referenceSourceCases(storage: () => { sql: SqlDriver; blobs: BlobStore }): void {
  describe("RFC-0045 step 8b: ReferenceValueSource in the store", () => {
    let n = 0;
    const open = (fieldTypes: FieldTypeSupport = YES) =>
      new SiteGraphStore({ ...storage(), gates: GATES_ENFORCED, fieldTypes });
    const fresh = async (s: Site) => (await open().getSite(s.id)) as Site;
    const withPreset = (s: Site, preset: StructuredDataPreset | undefined): Site => {
      const events = { ...s.collections?.events } as CollectionSettings;
      if (preset) events.structuredData = preset;
      else delete events.structuredData;
      return { ...s, collections: { ...s.collections, events } } as Site;
    };

    async function site(): Promise<Site> {
      n++;
      const store = open();
      const project = await store.createProject({
        name: "Reference sources",
        slug: `reference-sources-${n}`,
        ownerId: human.id,
        siteIds: [],
      });
      return store.createSite({
        projectId: project.id,
        name: "Reference sources",
        slug: `reference-sources-site-${n}`,
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
        collections: {
          places: { fields: [text("street"), text("city")] },
          events: { fields: [STARTS, VENUE] },
        },
      });
    }

    it("a new reference source needs fields: 3; a stored one stays through other writes", async () => {
      const s = await site();
      const refused = await outcome(
        open(TYPES_ONLY).updateSite(withPreset(await fresh(s), PRESET)),
      );
      expect(refused.code).toBe("reference_listings_unsupported");
      expect(refused.message).toContain("structuredData/properties/location.name");
      expect((await outcome(open().updateSite(withPreset(await fresh(s), PRESET)))).code).toBe(
        "ok",
      );
      // an unrelated settings change at fields: 2 keeps the stored sources
      const current = await fresh(s);
      const other = {
        ...current,
        collections: {
          ...current.collections,
          places: { fields: [text("street"), text("city"), text("zip")] },
        },
      } as Site;
      expect((await outcome(open(TYPES_ONLY).updateSite(other))).code).toBe("ok");
    });

    it("bundles: a reference source needs fields: 3", async () => {
      const s = await site();
      await open().updateSite(withPreset(await fresh(s), PRESET));
      const bundle = await exportSite(storage(), s.id);
      const at2 = await outcome(
        importSite(storage(), bundle, { mode: "replace", fieldTypes: TYPES_ONLY }),
      );
      expect(at2.code).toBe("reference_listings_unsupported");
      expect(
        (await outcome(importSite(storage(), bundle, { mode: "replace", fieldTypes: YES }))).code,
      ).toBe("ok");
    });

    it("a bundle with a source kind this version does not know is refused by the schema, plainly", async () => {
      // What an admin from before 8b answers to `kind: "reference"`: the same check, the same words.
      const s = await site();
      const bundle = await exportSite(storage(), s.id);
      const row = bundle.nodes.find((r) => r.kind === "site");
      if (!row) throw new Error("no site row");
      const body = withPreset(
        JSON.parse(row.body) as Site,
        {
          type: "Event",
          properties: {
            startDate: { kind: "field", field: "startsAt" },
            "location.name": { kind: "future", field: "venue" },
          },
        } as unknown as StructuredDataPreset,
      );
      row.body = canonicalJson(body);
      row.hash = await nodeHash(body);
      const r = await outcome(importSite(storage(), bundle, { mode: "replace", fieldTypes: YES }));
      expect(r.code).toBe("error");
      expect(r.message).toMatch(new RegExp(`^node ${s.id}: not a valid site`));
    });

    it("field operations on the target's field see the presets that read it", async () => {
      const s = await site();
      await open().updateSite(withPreset(await fresh(s), PRESET));
      const run = (op: Record<string, unknown>, dryRun = true) =>
        outcome(
          runFieldOperation(open(), s.id, { collection: "places", ...op } as never, {
            actor: human,
            dryRun,
          }),
        );
      const removed = await run({ op: "remove_field", key: "city" });
      expect(removed.code).toBe("list_field_in_use");
      expect(removed.message).toContain("location.address.addressLocality/targetField");
      // a type the path does not take: the reading preset's own check refuses the end state
      const retyped = await run({ op: "change_field_type", key: "city", type: "number" });
      expect(retyped.code).toBe("structured_data_invalid");
      // a rename renames the source with it
      expect((await run({ op: "rename_field", from: "city", to: "town" }, false)).code).toBe("ok");
      expect(
        (await fresh(s)).collections?.events?.structuredData?.properties[
          "location.address.addressLocality"
        ],
      ).toEqual({ kind: "reference", field: "venue", targetField: "town" });
    });
  });
}
