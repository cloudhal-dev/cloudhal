/**
 * RFC-0058 C6a's editor syncs without React: a field's `fieldSet` with its `baseHash`, a
 * `field_moved` conflict and its two answers, `saved`; a page's `patch` batches, someone else's
 * `pagePatched` carried under the person's change, their own confirmed, and a refusal shown on
 * its section with the change taken back.
 */
import type { LiveActor, LiveFrame, Page, Section } from "@cloudhal/core-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIELD_DEBOUNCE_MS, FieldSync } from "../src/lib/live-fields.ts";
import { valueHash } from "../src/lib/live-hash.ts";
import { PATCH_DEBOUNCE_MS, PageSync } from "../src/lib/live-page.ts";

// The same SHA-256 without WebCrypto's thread pool, which fake timers cannot wait for: a set's
// hash resolves in a microtask, so `settle` covers it however loaded the machine is.
// `live-hash.test.ts` pins the real browser hash to the room's.
vi.mock("../src/lib/live-hash.ts", async (load) => {
  const real = await load<typeof import("../src/lib/live-hash.ts")>();
  const { createHash } = await import("node:crypto");
  return {
    ...real,
    valueHash: async (value: unknown) =>
      createHash("sha256")
        .update(real.canonicalJson(value === undefined ? null : value))
        .digest("hex"),
  };
});

const ME = "user_me0000001";
const ada: LiveActor = {
  kind: "human",
  id: "user_ada000001",
  name: "Ada",
  color: "#0a7",
} as LiveActor;
const me: LiveActor = { kind: "human", id: ME, name: "Me", color: "#07a" } as LiveActor;
const frame = (f: Record<string, unknown>) => ({ schemaVersion: 1, seq: 1, ...f }) as LiveFrame;
type Sent = { kind: string } & Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Lets the timers and the hash's promise run. */
async function settle(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("FieldSync", () => {
  function fields() {
    const sent: Sent[] = [];
    const applied: Record<string, unknown>[] = [];
    const sync = new FieldSync({
      send: (f) => {
        sent.push(f);
        return true;
      },
      self: () => ME,
      apply: (values) => applied.push(values),
      changed: () => {},
    });
    sync.load({ title: "Hello", summary: null });
    return { sync, sent, applied };
  }

  it("sends a changed field once typing pauses, based on the value the person saw", async () => {
    const { sync, sent } = fields();
    sync.edit({ title: "Hello there", summary: null });
    expect(sync.state).toBe("saving");
    await settle(FIELD_DEBOUNCE_MS);
    expect(sent).toEqual([
      {
        kind: "fieldSet",
        field: "title",
        value: "Hello there",
        baseHash: await valueHash("Hello"),
      },
    ]);
    // Back as the room's value, then saved by a checkpoint.
    sync.receive(
      frame({
        kind: "fieldDelta",
        fields: [{ field: "title", value: "Hello there", hash: "h", actor: me, at: "t" }],
      }),
    );
    expect(sync.state).toBe("saving");
    sync.receive(frame({ kind: "notice", code: "saved", fields: ["title"] }));
    expect(sync.state).toBe("saved");
  });

  it("writes someone else's value into a field the person is not changing", () => {
    const { sync, applied } = fields();
    sync.receive(
      frame({
        kind: "fieldDelta",
        fields: [{ field: "summary", value: "From Ada", hash: "h", actor: ada, at: "t" }],
      }),
    );
    expect(applied).toEqual([{ summary: "From Ada" }]);
  });

  it("writes the person's own value from another tab into this one", async () => {
    const { sync, sent, applied } = fields();
    sync.receive(
      frame({
        kind: "fieldDelta",
        fields: [{ field: "summary", value: "From my other tab", hash: "h", actor: me, at: "t" }],
      }),
    );
    expect(applied).toEqual([{ summary: "From my other tab" }]);
    // Not this tab's set: nothing waits for `saved`, and the next set is based on the new value.
    expect(sync.state).not.toBe("saving");
    sync.edit({ title: "Hello", summary: "From my other tab, and this one" });
    await settle(FIELD_DEBOUNCE_MS);
    expect(sent.at(-1)).toMatchObject({
      field: "summary",
      baseHash: await valueHash("From my other tab"),
    });
  });

  it("shows field_moved until the person keeps theirs or takes the other", async () => {
    const { sync, sent, applied } = fields();
    sync.edit({ title: "Mine", summary: null });
    await settle(FIELD_DEBOUNCE_MS);
    const shown = sync.receive(
      frame({
        kind: "notice",
        code: "field_moved",
        field: "title",
        value: "Theirs",
        hash: "h",
        by: ada,
      }),
    );
    expect(shown).toBe(true);
    expect(sync.conflicts).toEqual([{ field: "title", value: "Theirs", by: ada }]);
    // Nothing overwritten: the editor still shows "Mine".
    expect(applied).toEqual([]);

    sync.keepMine("title");
    await settle(0);
    expect(sync.conflicts).toEqual([]);
    expect(sent.at(-1)).toEqual({
      kind: "fieldSet",
      field: "title",
      value: "Mine",
      baseHash: await valueHash("Theirs"),
    });

    sync.receive(
      frame({
        kind: "notice",
        code: "field_moved",
        field: "title",
        value: "Theirs again",
        hash: "h",
        by: ada,
      }),
    );
    sync.useTheirs("title");
    expect(applied).toEqual([{ title: "Theirs again" }]);
    expect(sync.conflicts).toEqual([]);
  });

  it("shows a refusal on the field and does not send the value again", async () => {
    const { sync, sent } = fields();
    sync.edit({ title: "x".repeat(10), summary: null });
    await settle(FIELD_DEBOUNCE_MS);
    const shown = sync.receive(
      frame({
        kind: "rejected",
        code: "invalid_value",
        issues: [{ code: "invalid_value", field: "title" }],
      }),
    );
    expect(shown).toBe(true);
    expect(sync.refusal("title")).toBe("invalid_value");
    await settle(FIELD_DEBOUNCE_MS * 3);
    expect(sent).toHaveLength(1);
  });

  it("leaves a claim's refusal to the room's toasts", () => {
    const { sync } = fields();
    expect(sync.receive(frame({ kind: "rejected", code: "claim_conflict", issues: [] }))).toBe(
      false,
    );
  });
});

const section = (id: string, body: string) =>
  ({ id, kind: "richText", format: "markdown", body }) as unknown as Section;

const page = (sections: Section[]): Page =>
  ({
    schemaVersion: 1,
    id: "page_home00001",
    siteId: "site_1",
    rev: 3,
    path: "/",
    locale: "en",
    title: "Home",
    status: "draft",
    sections,
  }) as unknown as Page;

describe("PageSync", () => {
  function pages(start: Page) {
    const sent: Sent[] = [];
    const applied: Section[][] = [];
    const told: Record<string, unknown>[] = [];
    const resync = vi.fn();
    let draft = start;
    const sync = new PageSync({
      send: (f) => {
        sent.push(f);
        return true;
      },
      apply: (sections) => {
        applied.push(sections);
        draft = { ...draft, sections };
      },
      fields: (values) => told.push(values),
      resync,
      changed: () => {},
    });
    sync.load(start);
    sync.receive(frame({ kind: "welcome", version: 7, presence: [], claims: [], workItems: [] }));
    sync.stored(start);
    const edit = (next: Page) => {
      draft = next;
      sync.edit(next);
    };
    return { sync, sent, applied, told, resync, edit, draft: () => draft };
  }

  it("sends the person's section change as one batch on the room's version", async () => {
    const a = section("sec_a", "A");
    const { sync, sent, edit } = pages(page([a]));
    edit(page([section("sec_a", "A, edited")]));
    await settle(PATCH_DEBOUNCE_MS);
    expect(sent).toHaveLength(1);
    const patch = sent[0] as Sent & {
      rev: number;
      ops: unknown[];
      clientId: string;
      batchId: string;
    };
    expect(patch.kind).toBe("patch");
    expect(patch.rev).toBe(7);
    expect(patch.ops).toEqual([{ op: "replace", path: "/sections/0/body", value: "A, edited" }]);
    expect(patch.batchId).toMatch(new RegExp(`^${patch.clientId}:[a-z0-9]+:1$`));
    expect(sync.pending).toBe(true);

    // Its own batch back confirms it.
    sync.receive(
      frame({
        kind: "pagePatched",
        rev: 8,
        ops: patch.ops,
        actor: me,
        clientId: patch.clientId,
        batchId: patch.batchId,
      }),
    );
    expect(sync.pending).toBe(false);
    expect(sync.version).toBe(8);
  });

  it("applies someone else's patch and keeps the person's change on top", async () => {
    const a = section("sec_a", "A");
    const b = section("sec_b", "B");
    const { sync, sent, edit, draft } = pages(page([a, b]));
    // The person changes B; before it goes up, Ada inserts a section at the top.
    edit(page([a, section("sec_b", "B, mine")]));
    const n = section("sec_new", "New");
    sync.receive(
      frame({
        kind: "pagePatched",
        rev: 8,
        ops: [{ op: "add", path: "/sections/0", value: n }],
        actor: ada,
      }),
    );
    expect(draft().sections.map((s) => s.id)).toEqual(["sec_new", "sec_a", "sec_b"]);
    expect((draft().sections[2] as unknown as { body: string }).body).toBe("B, mine");
    await settle(PATCH_DEBOUNCE_MS);
    const patch = sent.at(-1) as Sent & { rev: number; ops: unknown[] };
    expect(patch.rev).toBe(8);
    expect(patch.ops).toEqual([{ op: "replace", path: "/sections/2/body", value: "B, mine" }]);
  });

  it("tells the fields a patch's title", () => {
    const { sync, told } = pages(page([section("sec_a", "A")]));
    sync.receive(
      frame({
        kind: "pagePatched",
        rev: 8,
        ops: [{ op: "replace", path: "/title", value: "Start" }],
        actor: ada,
      }),
    );
    expect(told).toEqual([{ title: "Start" }]);
  });

  it("shows a refusal on its section and takes the batch's change back", async () => {
    const a = section("sec_a", "A");
    const { sync, edit, draft } = pages(page([a]));
    edit(page([section("sec_a", "A, refused")]));
    await settle(PATCH_DEBOUNCE_MS);
    const shown = sync.receive(
      frame({
        kind: "rejected",
        code: "structure_changed",
        issues: [{ code: "structure_changed", pointer: "/sections/0/body" }],
      }),
    );
    expect(shown).toBe(true);
    expect(sync.refusals).toEqual([
      expect.objectContaining({
        sectionId: "sec_a",
        pointer: "/sections/0/body",
        code: "structure_changed",
      }),
    ]);
    expect((draft().sections[0] as unknown as { body: string }).body).toBe("A");
    sync.dismiss(sync.refusals[0]?.id ?? "");
    expect(sync.refusals).toEqual([]);
  });

  it("joins again when the room says the batch's version is too old", async () => {
    const { sync, edit, resync } = pages(page([section("sec_a", "A")]));
    edit(page([section("sec_a", "A2")]));
    await settle(PATCH_DEBOUNCE_MS);
    sync.receive(frame({ kind: "rejected", code: "resync", issues: [{ code: "resync" }] }));
    expect(resync).toHaveBeenCalled();
  });

  it("builds the room's unsaved draft after a welcome from the stored page", () => {
    const stored = page([section("sec_a", "A")]);
    const { sync, draft } = pages(stored);
    sync.receive(frame({ kind: "welcome", version: 12, presence: [], claims: [], workItems: [] }));
    // The room's unsaved draft comes right behind the welcome, before the stored page arrives.
    sync.receive(
      frame({
        kind: "pagePatched",
        rev: 12,
        ops: [{ op: "replace", path: "/sections/0/body", value: "A, unsaved" }],
        actor: ada,
      }),
    );
    sync.stored(stored);
    expect(sync.version).toBe(12);
    expect((draft().sections[0] as unknown as { body: string }).body).toBe("A, unsaved");
  });
});
