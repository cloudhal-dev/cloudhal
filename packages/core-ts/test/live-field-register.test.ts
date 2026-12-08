import type { ContentEntry, LiveFrame, Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/hash.ts";
import {
  CHECKED_KEYWORDS,
  type Schema,
  topFieldSchemas,
  uncheckedKeyword,
} from "../src/live/field-values.ts";
import { runFieldGate } from "../src/live/gates/fields.ts";
import {
  FIELD_MOVED_MS,
  FieldRegister,
  fieldRefusal,
  liveFieldsOf,
  noticeFrame,
  valueHash,
  withLiveFields,
} from "../src/live/index.ts";
import { EVENT_FIELDS } from "./fields-fixture.ts";
import { agent, expectFrames, person, T0 } from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const BOT = agent("key_01J0EF56GH");
const IMPORT = person("user_01HZX9CC33", "Importer");

const entry = (): Promise<FieldRegister> =>
  FieldRegister.open({
    node: "entry",
    definitions: EVENT_FIELDS,
    values: { title: "Launch", summary: "Soon", "fields.price": 10 },
  });

describe("valueHash", () => {
  it("is SHA-256 of canonical JSON, absent as null", async () => {
    expect(await valueHash({ b: 1, a: [2] })).toBe(await sha256Hex('{"a":[2],"b":1}'));
    expect(await valueHash(undefined)).toBe(await sha256Hex("null"));
    expect(await valueHash("x")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("FieldRegister.set (§4)", () => {
  it("applies a set on the current hash and reports the change", async () => {
    const r = await entry();
    const base = r.get("title").hash;
    expect(base).toBe(await valueHash("Launch"));
    const res = await r.set({
      field: "title",
      value: "Launch day",
      baseHash: base,
      actor: ADA,
      now: T0,
    });
    expect(res).toEqual({
      status: "applied",
      change: {
        field: "title",
        value: "Launch day",
        hash: await valueHash("Launch day"),
        actor: ADA,
        at: new Date(T0).toISOString(),
      },
    });
    expect(r.get("title")).toMatchObject({ value: "Launch day", by: ADA, at: T0 });
    if (res.status === "applied")
      expectFrames([
        { schemaVersion: 1, kind: "fieldDelta", seq: 1, fields: [res.change] } as LiveFrame,
      ]);
  });

  it("answers field_moved on a stale hash while someone else's change is fresh", async () => {
    const r = await entry();
    const seen = r.get("title").hash;
    await r.set({ field: "title", value: "Ada's", baseHash: seen, actor: ADA, now: T0 });
    const res = await r.set({
      field: "title",
      value: "Bob's",
      baseHash: seen,
      actor: BOB,
      now: T0 + FIELD_MOVED_MS - 1,
    });
    expect(res).toEqual({
      status: "moved",
      notice: {
        code: "field_moved",
        field: "title",
        value: "Ada's",
        hash: await valueHash("Ada's"),
        by: ADA,
      },
    });
    expect(r.get("title").value).toBe("Ada's");
    if (res.status === "moved") expectFrames([noticeFrame(2, res.notice) as LiveFrame]);
  });

  it("lets a stale hash win once the other change is 5 s old, and never stops its own writer", async () => {
    const r = await entry();
    const seen = r.get("title").hash;
    await r.set({ field: "title", value: "Ada's", baseHash: seen, actor: ADA, now: T0 });
    const late = await r.set({
      field: "title",
      value: "Bob's",
      baseHash: seen,
      actor: BOB,
      now: T0 + FIELD_MOVED_MS,
    });
    expect(late.status).toBe("applied");
    const own = await r.set({
      field: "title",
      value: "Bob again",
      baseHash: seen,
      actor: BOB,
      now: T0 + FIELD_MOVED_MS + 1,
    });
    expect(own.status).toBe("applied");
    expect(r.get("title").value).toBe("Bob again");
  });

  it("treats a stale set of the field's own value as unchanged", async () => {
    const r = await entry();
    const seen = r.get("summary").hash;
    await r.set({ field: "summary", value: "Now", baseHash: seen, actor: ADA, now: T0 });
    const res = await r.set({
      field: "summary",
      value: "Now",
      baseHash: seen,
      actor: BOT,
      now: T0 + 1,
    });
    expect(res).toEqual({ status: "unchanged", hash: await valueHash("Now") });
  });

  it("clears with null and remembers who cleared it", async () => {
    const r = await entry();
    const seen = r.get("summary").hash;
    const res = await r.set({ field: "summary", value: null, baseHash: seen, actor: ADA, now: T0 });
    expect(res.status).toBe("applied");
    expect(r.values()).not.toHaveProperty("summary");
    const stale = await r.set({
      field: "summary",
      value: "Again",
      baseHash: seen,
      actor: BOB,
      now: T0 + 10,
    });
    expect(stale).toMatchObject({
      status: "moved",
      notice: { value: null, hash: await valueHash(null) },
    });
  });
});

describe("FieldRegister.setAll (C4a)", () => {
  it("sets every field of one write, leaving unchanged ones out", async () => {
    const r = await entry();
    const res = await r.setAll([
      { field: "title", value: "Launch", baseHash: r.get("title").hash, actor: BOT, now: T0 },
      { field: "summary", value: "Today", baseHash: r.get("summary").hash, actor: BOT, now: T0 },
      {
        field: "fields.price",
        value: 12,
        baseHash: r.get("fields.price").hash,
        actor: BOT,
        now: T0,
      },
    ]);
    expect(res).toMatchObject({
      status: "applied",
      changes: [
        { field: "summary", value: "Today", actor: BOT },
        { field: "fields.price", value: 12, actor: BOT },
      ],
    });
    expect(
      r
        .dirty()
        .map((d) => d.field)
        .sort(),
    ).toEqual(["fields.price", "summary"]);
  });

  it("sets nothing when one field moved or is refused", async () => {
    const r = await entry();
    const seen = r.get("summary").hash;
    await r.set({ field: "summary", value: "Ada's", baseHash: seen, actor: ADA, now: T0 });
    const moved = await r.setAll([
      { field: "title", value: "Bot's", baseHash: r.get("title").hash, actor: BOT, now: T0 + 10 },
      { field: "summary", value: "Bot's", baseHash: seen, actor: BOT, now: T0 + 10 },
    ]);
    expect(moved).toMatchObject({
      status: "moved",
      notice: { code: "field_moved", field: "summary" },
    });
    const refused = await r.setAll([
      { field: "title", value: "Bot's", baseHash: r.get("title").hash, actor: BOT, now: T0 + 10 },
      {
        field: "fields.price",
        value: 0.1,
        baseHash: r.get("fields.price").hash,
        actor: BOT,
        now: T0 + 10,
      },
    ]);
    expect(refused).toMatchObject({ status: "refused" });
    expect(r.get("title").value).toBe("Launch");
    // `checked` skips the value checks; `force` (a logged op applied again) never answers moved.
    expect(
      await r.setAll(
        [{ field: "summary", value: "Replayed", baseHash: seen, actor: BOT, now: T0 + 10 }],
        { force: true },
      ),
    ).toMatchObject({ status: "applied", changes: [{ field: "summary", value: "Replayed" }] });
    expect(
      await r.setAll(
        [
          {
            field: "fields.price",
            value: 0.1,
            baseHash: r.get("fields.price").hash,
            actor: BOT,
            now: T0,
          },
        ],
        { checked: true },
      ),
    ).toMatchObject({ status: "applied" });
  });
});

describe("value checks", () => {
  const current = { title: "T", "fields.price": 10 };
  const rules = { node: "entry" as const, definitions: EVENT_FIELDS };

  it("checks typed fields with RFC-0041's checker", () => {
    expect(fieldRefusal("fields.price", 12.5, rules, current)).toBeUndefined();
    expect(fieldRefusal("fields.price", 2000, rules, current)).toMatchObject({
      code: "invalid_value",
      issues: [{ code: "invalid_value", field: "fields.price" }],
    });
    expect(fieldRefusal("fields.nope", 1, rules, current)).toMatchObject({ code: "unknown_field" });
    expect(fieldRefusal("fields.price", null, rules, current)).toBeUndefined();
    // Without definitions a collection's fields stay any JSON.
    expect(fieldRefusal("fields.anything", { a: [1] }, { node: "entry" }, current)).toBeUndefined();
  });

  it("refuses a non-localized field on a translation", () => {
    const original = { id: "entry_01J0AB12CD", values: { price: 10 } };
    expect(fieldRefusal("fields.price", 11, { ...rules, original }, current)).toMatchObject({
      code: "field_not_localized",
    });
  });

  it("checks top-level fields against the contract's limits", () => {
    expect(fieldRefusal("title", "x".repeat(300), rules, current)).toBeUndefined();
    expect(fieldRefusal("title", "x".repeat(301), rules, current)).toMatchObject({
      code: "invalid_value",
    });
    expect(fieldRefusal("title", "", rules, current)).toMatchObject({ code: "invalid_value" });
    expect(fieldRefusal("title", null, rules, current)).toMatchObject({ code: "invalid_value" });
    expect(fieldRefusal("summary", null, rules, current)).toBeUndefined();
    expect(fieldRefusal("summary", 3, rules, current)).toMatchObject({ code: "invalid_value" });
    expect(fieldRefusal("seo.description", "x", rules, current)).toMatchObject({
      code: "unknown_field",
    });
    const page = { node: "page" as const };
    expect(fieldRefusal("seo.description", "x".repeat(500), page, current)).toBeUndefined();
    expect(fieldRefusal("seo.description", "x".repeat(501), page, current)).toBeDefined();
    expect(fieldRefusal("seo.noindex", "yes", page, current)).toBeDefined();
    expect(fieldRefusal("seo.ogImage", { src: "/a.png", alt: "A" }, page, current)).toBeUndefined();
    expect(fieldRefusal("seo.ogImage", { src: "/a.png" }, page, current)?.messages).toEqual([
      "seo.ogImage.alt is required",
    ]);
    expect(
      fieldRefusal("seo.ogImage", { src: "/a.png", alt: "", assetId: "nope" }, page, current),
    ).toBeDefined();
    expect(
      fieldRefusal("seo.ogImage", { src: "/a.png", alt: "A", extra: 1 }, page, current)?.messages,
    ).toEqual(["seo.ogImage.extra is not a property"]);
    expect(fieldRefusal("seo", { title: "T" }, page, current)).toMatchObject({
      code: "unknown_field",
    });
    expect(fieldRefusal("summary", "x", page, current)).toMatchObject({ code: "unknown_field" });
  });

  it("refuses a set the checks refuse, and leaves the field alone", async () => {
    const r = await entry();
    const res = await r.set({
      field: "fields.price",
      value: -1,
      baseHash: r.get("fields.price").hash,
      actor: BOT,
      now: T0,
    });
    expect(res).toMatchObject({ status: "refused", code: "invalid_value" });
    expect(r.get("fields.price").value).toBe(10);
  });
});

describe("the top-level fields' contract keywords", () => {
  /** Every keyword of `schema` and what it reaches: local `$ref`s and nested properties. */
  function keywords(schema: Schema, root: Schema, path: string, seen: Set<Schema>, out: string[]) {
    if (seen.has(schema)) return;
    seen.add(schema);
    for (const key of Object.keys(schema)) out.push(`${path}: ${key}`);
    if ("additionalProperties" in schema && schema.additionalProperties !== false)
      out.push(`${path}: additionalProperties ${JSON.stringify(schema.additionalProperties)}`);
    const ref = schema.$ref;
    if (typeof ref === "string") {
      expect(ref, path).toMatch(/^#\/\$defs\//);
      const target = (root.$defs as Record<string, Schema>)[ref.slice(8)];
      expect(target, `${path} → ${ref}`).toBeDefined();
      keywords(target as Schema, root, `${path} → ${ref}`, seen, out);
    }
    for (const [key, prop] of Object.entries((schema.properties as Record<string, Schema>) ?? {}))
      keywords(prop, root, `${path}.${key}`, seen, out);
  }

  it("are all ones the room checks, so a contract change fails here, not at a checkpoint", () => {
    const found: string[] = [];
    let fields = 0;
    for (const node of ["entry", "page"] as const)
      for (const [field, { schema, root }] of topFieldSchemas(node)) {
        fields++;
        keywords(schema, root, `${node} ${field}`, new Set(), found);
      }
    expect(fields).toBeGreaterThanOrEqual(8);
    // seo.ogImage reaches ImageRef, and its assetId reaches Id.
    expect(found).toContainEqual(
      expect.stringMatching(
        /seo\.ogImage → #\/\$defs\/ImageRef\.assetId → #\/\$defs\/Id: pattern$/,
      ),
    );
    const unchecked = found.filter((k) => {
      const keyword = k.slice(k.lastIndexOf(": ") + 2);
      return !CHECKED_KEYWORDS.has(keyword);
    });
    expect(unchecked).toEqual([]);
  });

  it("fails closed on a keyword it does not check", () => {
    expect(uncheckedKeyword({ type: "string", maxLength: 3 })).toBeUndefined();
    expect(uncheckedKeyword({ type: "string", enum: ["a"] })).toBe("enum");
    expect(uncheckedKeyword({ type: "string", format: "uri" })).toBe("format");
    expect(uncheckedKeyword({ type: "object", additionalProperties: true })).toBe(
      "additionalProperties",
    );
    expect(uncheckedKeyword({ type: "object", additionalProperties: false })).toBeUndefined();
  });
});

describe("checkpoints and outside writes (§5)", () => {
  it("keeps a field set during a checkpoint dirty", async () => {
    const r = await entry();
    await r.set({ field: "title", value: "A", baseHash: r.get("title").hash, actor: ADA, now: T0 });
    const writing = r.dirty();
    expect(writing.map((w) => w.field)).toEqual(["title"]);
    await r.set({
      field: "summary",
      value: "B",
      baseHash: r.get("summary").hash,
      actor: BOB,
      now: T0 + 1,
    });
    r.checkpointed(writing);
    expect(r.dirty().map((w) => w.field)).toEqual(["summary"]);
    r.checkpointed();
    expect(r.dirty()).toEqual([]);
  });

  it("takes what only the store changed, keeps what both changed and reports it", async () => {
    const r = await entry();
    await r.set({
      field: "title",
      value: "Room's",
      baseHash: r.get("title").hash,
      actor: ADA,
      now: T0,
    });
    const merge = await r.mergeExternal(
      { title: "Store's", summary: "Store's summary", "fields.price": 10, "fields.seats": 40 },
      { actor: IMPORT, now: T0 + 100 },
    );
    expect(merge.merged).toEqual(["title"]);
    expect(merge.notice).toEqual({ code: "merged_live", fields: ["title"] });
    expect(merge.changes.map((c) => [c.field, c.value, c.actor.id])).toEqual([
      ["fields.seats", 40, IMPORT.id],
      ["summary", "Store's summary", IMPORT.id],
    ]);
    expect(r.get("title").value).toBe("Room's");
    // The room's title is still to be written; the store's values are the new base.
    expect(r.dirty().map((w) => w.field)).toEqual(["title"]);
    if (merge.notice) expectFrames([noticeFrame(3, merge.notice) as LiveFrame]);
    // A stale set right after the outside write sees it moved.
    const stale = await r.set({
      field: "summary",
      value: "x",
      baseHash: await valueHash("Soon"),
      actor: BOB,
      now: T0 + 200,
    });
    expect(stale).toMatchObject({ status: "moved", notice: { by: IMPORT } });
  });

  it("clears a field the store removed, and agrees when both wrote the same", async () => {
    const r = await entry();
    await r.set({
      field: "title",
      value: "Same",
      baseHash: r.get("title").hash,
      actor: ADA,
      now: T0,
    });
    const merge = await r.mergeExternal(
      { title: "Same", "fields.price": 10 },
      { actor: IMPORT, now: T0 },
    );
    expect(merge.merged).toEqual([]);
    expect(merge.notice).toBeUndefined();
    expect(merge.changes.map((c) => [c.field, c.value])).toEqual([["summary", null]]);
    expect(r.dirty()).toEqual([]);
    expect(r.values()).toEqual({ title: "Same", "fields.price": 10 });
  });

  it("takes nothing when the store did not change", async () => {
    const r = await entry();
    await r.set({
      field: "summary",
      value: "Mine",
      baseHash: r.get("summary").hash,
      actor: ADA,
      now: T0,
    });
    const merge = await r.mergeExternal(
      { title: "Launch", summary: "Soon", "fields.price": 10 },
      { actor: IMPORT, now: T0 },
    );
    expect(merge).toEqual({ changes: [], merged: [] });
    expect(r.get("summary").value).toBe("Mine");
  });
});

describe("liveFieldsOf / withLiveFields", () => {
  const e = {
    schemaVersion: 1,
    id: "entry_01J0AB12CD",
    title: "Launch",
    summary: "Soon",
    fields: { price: 10 },
  } as unknown as ContentEntry;
  const p = {
    schemaVersion: 1,
    id: "page_01J0AB12CD",
    title: "Home",
    sections: [],
    seo: { description: "D" },
  } as unknown as Page;

  it("reads a node's fields by path and writes them back", () => {
    expect(liveFieldsOf(e)).toEqual({ title: "Launch", summary: "Soon", "fields.price": 10 });
    expect(liveFieldsOf(p)).toEqual({ title: "Home", "seo.description": "D" });
    expect(withLiveFields(e, { summary: null, "fields.seats": 3, "fields.price": null })).toEqual({
      ...e,
      summary: undefined,
      fields: { seats: 3 },
    });
    const cleared = withLiveFields(p, { "seo.description": null, title: "Start" });
    expect(cleared).not.toHaveProperty("seo");
    expect(cleared.title).toBe("Start");
  });
});

describe("§11a gates 1 and 4 on fields", () => {
  it("converges 3 people and 1 agent and answers every set over a few seeds", async () => {
    for (let seed = 1; seed <= 8; seed++) {
      const report = await runFieldGate({ seed });
      expect(report.failures).toEqual([]);
      expect(report.stats.applied).toBeGreaterThan(0);
    }
  });
});
