/**
 * RFC-0045 step 8b: `ReferenceValueSource` — the save-time check against the reference and its
 * target collection, the per-entry build from `ctx.references` (a missing member emits nothing,
 * and a missing required value drops the document), the step-8 gate's count, and what field
 * operations make of the two fields a source names.
 */
import type {
  CollectionSettings,
  FieldDefinition,
  StructuredDataPreset,
} from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { resolveFields } from "../src/fields/resolve.ts";
import { listingFeatureUses } from "../src/references/listing-gate.ts";
import { renameSettingsReferences, settingsUses } from "../src/store/collection-settings.ts";
import {
  checkStructuredData,
  presetsReading,
  type ReferencedValues,
  structuredDataFor,
} from "../src/structured-data/index.ts";

const L = { en: { label: "x" } };
const f = (key: string, type: FieldDefinition["type"], extra: object = {}): FieldDefinition =>
  ({ key, type, labels: L, localized: false, ...extra }) as FieldDefinition;
const PLACES: FieldDefinition[] = [
  f("street", "text"),
  f("city", "text"),
  f("capacity", "number"),
  f("site", "url"),
];
const EVENTS: FieldDefinition[] = [
  f("startsAt", "datetime"),
  f("venue", "reference", { collections: ["places"] }),
  f("hosts", "reference", { collections: ["places"], multiple: true }),
  f("either", "reference", { collections: ["places", "people"] }),
  f("city", "text"),
];

const EVENT: StructuredDataPreset = {
  type: "Event",
  properties: {
    startDate: { kind: "field", field: "startsAt" },
    "location.name": { kind: "reference", field: "venue", property: "title" },
    "organizer.url": { kind: "reference", field: "venue", property: "url" },
    "location.address.streetAddress": { kind: "reference", field: "venue", targetField: "street" },
    "location.address.addressLocality": { kind: "reference", field: "venue", targetField: "city" },
  },
};

const siteWith = (preset: StructuredDataPreset) => ({
  name: "Halls & Co",
  defaultLocale: "en",
  timeZone: "Europe/Istanbul",
  collections: {
    places: { fields: PLACES } as CollectionSettings,
    events: { fields: EVENTS, structuredData: preset } as CollectionSettings,
  },
});
const codes = (preset: StructuredDataPreset) =>
  checkStructuredData(siteWith(preset)).map(
    (i) => `${i.code} ${i.path.replace("collections/events/structuredData/properties/", "")}`,
  );
const withProp = (path: string, source: unknown): StructuredDataPreset =>
  ({ ...EVENT, properties: { ...EVENT.properties, [path]: source } }) as StructuredDataPreset;

describe("checkStructuredData: reference sources", () => {
  it("accepts card properties and fitting fields of the one target collection", () => {
    expect(codes(EVENT)).toEqual([]);
  });

  it("needs a single reference with one target, and exactly one of property and targetField", () => {
    const at = "location.name";
    expect(codes(withProp(at, { kind: "reference", field: "hosts", property: "title" }))).toEqual([
      `source_mismatch ${at}/field`,
    ]);
    expect(codes(withProp(at, { kind: "reference", field: "either", property: "title" }))).toEqual([
      `source_mismatch ${at}/field`,
    ]);
    expect(codes(withProp(at, { kind: "reference", field: "city", property: "title" }))).toEqual([
      `source_mismatch ${at}/field`,
    ]);
    expect(codes(withProp(at, { kind: "reference", field: "nope", property: "title" }))).toEqual([
      `unknown_field ${at}/field`,
    ]);
    expect(codes(withProp(at, { kind: "reference", field: "venue" }))).toEqual([
      `source_mismatch ${at}`,
    ]);
    expect(
      codes(
        withProp(at, { kind: "reference", field: "venue", property: "title", targetField: "city" }),
      ),
    ).toEqual([`source_mismatch ${at}`]);
  });

  it("checks a card property against the path's kind, and a target field by the type rules", () => {
    expect(
      codes(withProp("location.name", { kind: "reference", field: "venue", property: "url" })),
    ).toEqual(["source_mismatch location.name/property"]);
    expect(
      codes(
        withProp("location.address.postalCode", {
          kind: "reference",
          field: "venue",
          targetField: "capacity",
        }),
      ),
    ).toEqual(["source_mismatch location.address.postalCode/targetField"]);
    expect(
      codes(withProp("location.name", { kind: "reference", field: "venue", targetField: "gone" })),
    ).toEqual(["unknown_field location.name/targetField"]);
    // a text field of the target does not fill a url path
    expect(
      codes(withProp("organizer.url", { kind: "reference", field: "venue", targetField: "city" })),
    ).toEqual(["source_mismatch organizer.url/targetField"]);
  });
});

describe("structuredDataFor: reference sources", () => {
  const entry = {
    collection: "events",
    title: "Jazz Night",
    body: { format: "markdown" as const, value: "Live jazz." },
  };
  const values = { startsAt: { at: "2026-11-05T16:30:00Z", timeZone: "Europe/Istanbul" } };
  const site = siteWith(EVENT);
  const resolved = resolveFields(site, {
    id: "entry_01HZX8K3Q9EV",
    collection: "events",
    fields: { ...values, venue: "entry_01HZX8K3QHALL1" },
  });
  const hall: ReferencedValues = {
    member: { title: "Grand Hall" },
    fields: resolveFields(site, {
      id: "entry_01HZX8K3QHALL1",
      collection: "places",
      fields: { street: "İstiklal Cd. 1", city: "Istanbul" },
    }),
    url: "/places/grand-hall",
  };
  const ctx = (references?: Map<string, ReferencedValues>) => ({
    origin: "https://halls.test",
    ...(references ? { references } : {}),
  });

  it("builds Event.location as a Place with a PostalAddress from the venue entry", () => {
    const r = structuredDataFor(site, resolved, entry, ctx(new Map([["venue", hall]])));
    expect(r.issues).toEqual([]);
    expect(r.doc?.organizer).toEqual({
      "@type": "Organization",
      url: "https://halls.test/places/grand-hall",
    });
    expect(r.doc?.location).toEqual({
      "@type": "Place",
      name: "Grand Hall",
      address: {
        "@type": "PostalAddress",
        streetAddress: "İstiklal Cd. 1",
        addressLocality: "Istanbul",
      },
    });
  });

  it("drops the document when the referenced entry gives no required value", () => {
    // no member the view shows: location.name is required
    const none = structuredDataFor(site, resolved, entry, ctx());
    expect(none.doc).toBeUndefined();
    expect(none.issues.map((i) => [i.code, i.path])).toEqual([
      ["required_value_missing", "location.name"],
      ["required_value_missing", "location.address"],
    ]);
    // a member without an address: the address group is missing
    const bare: ReferencedValues = { ...hall, fields: {} };
    const noAddress = structuredDataFor(site, resolved, entry, ctx(new Map([["venue", bare]])));
    expect(noAddress.doc).toBeUndefined();
    expect(noAddress.issues.map((i) => i.path)).toEqual(["location.address"]);
  });
});

describe("the step-8 gate and field operations", () => {
  it("counts a new or changed reference source, not a stored one", () => {
    const site = siteWith(EVENT);
    const paths = listingFeatureUses(site).map((u) => u.path);
    expect(paths).toHaveLength(4);
    expect(paths[0]).toBe("collections/events/structuredData/properties/location.name");
    expect(listingFeatureUses(site, site)).toEqual([]);
    const changed = siteWith(
      withProp("location.name", { kind: "reference", field: "venue", property: "summary" }),
    );
    expect(listingFeatureUses(changed, site).map((u) => u.path)).toEqual([
      "collections/events/structuredData/properties/location.name",
    ]);
  });

  it("finds and renames both fields a source names, across collections", () => {
    const site = siteWith(EVENT);
    expect(settingsUses(site, "places", "city")).toEqual([
      "collections/events/structuredData/properties/location.address.addressLocality/targetField",
    ]);
    expect(settingsUses(site, "events", "venue")).toHaveLength(4);
    expect(settingsUses(site, "events", "city")).toEqual([]);
    expect(presetsReading(site, "places")).toEqual(["events"]);
    const renamed = renameSettingsReferences(site, "places", "city", "town");
    expect(
      renamed.collections?.events?.structuredData?.properties["location.address.addressLocality"],
    ).toEqual({ kind: "reference", field: "venue", targetField: "town" });
    const byRef = renameSettingsReferences(site, "events", "venue", "place");
    expect(byRef.collections?.events?.structuredData?.properties["location.name"]).toEqual({
      kind: "reference",
      field: "place",
      property: "title",
    });
  });
});
