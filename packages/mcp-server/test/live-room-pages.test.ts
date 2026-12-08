/**
 * RFC-0058 C4b: sequenced page patches in a room's one log, as a Durable Object runs it (`log`
 * durability over an op log in its storage, here in memory). People's `patch` frames and an
 * agent's `patch_draft` go through one `PageSequencer`: concurrent edits of different components
 * converge without a 409, the same property is last writer wins, a structural change wins with
 * pointers, a resent batch is answered once, a Form needs `forms:write`, a whole-page REST save is
 * sequenced as a patch, and the version a client holds never goes back.
 */
import type {
  LiveActor,
  LivePagePatchedFrame,
  LivePatchFrame,
  Page,
  Section,
  SurfaceSection,
} from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import { Coordination, PresenceRoom, type RoomWriteRequest } from "@cloudhal/core-ts/live";
import { applyPatch, CATALOG_SUPPORTED, type PatchOp } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type OpLogStorage, pageFrames, patchInRoom, RoomWrites } from "../src/live-room.ts";
import { memoryLog } from "./live-room-fixture.ts";

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_roompage01", "Ada");
const BOB = person("user_roompage02", "Bob");
const CAL = person("user_roompage03", "Cal");
const BOT: LiveActor = {
  kind: "agent",
  id: "agent_roompage01",
  name: "Bot",
  color: "#336699",
  mode: "auto",
};

type Component = SurfaceSection["components"][number];
const heading = (id: string, text: string): Component => ({
  id,
  component: "Heading",
  props: { text, level: 2 },
});
/** A surface whose root stack holds one heading per text (`h0`, `h1`, …). */
const stack = (id: string, texts: string[]): Section =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
      ...texts.map((t, i) => heading(`h${i}`, t)),
    ],
  }) as Section;

const contact = (): Section =>
  ({
    id: "sec_pagecontact1",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["f"] },
      {
        id: "f",
        component: "Form",
        props: {
          purpose: "contact",
          submitLabel: "Send message",
          successMessage: "Thanks, we answer within two days.",
          privacyHref: "/privacy",
        },
        children: ["email"],
      },
      {
        id: "email",
        component: "TextField",
        props: {
          label: "Email",
          name: "email",
          kind: "email",
          autocomplete: "email",
          required: true,
        },
      },
    ],
  }) as Section;

/** Sets heading `h<index>`'s text in section `section` (component `index + 1`). */
const setText = (section: number, index: number, value: string): PatchOp => ({
  op: "replace",
  path: `/sections/${section}/components/${index + 1}/props/text`,
  value,
});

const textOf = (page: Page, section: number, id: string): unknown =>
  (page.sections[section] as SurfaceSection).components.find((c) => c.id === id)?.props?.text;

describe("page patches in a room's log (C4b)", () => {
  let sql: BetterSqlite3Driver;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let page: Page;
  let skew = 0;
  const now = () => Date.now() + skew;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = { sql, blobs: new MemoryBlobStore(), catalog: CATALOG_SUPPORTED };
    store = new SiteGraphStore(options);
    const site = await seedStarterSite(store, { name: "Pages", slug: "pages" });
    const dee = { kind: "human" as const, id: "user_roompage09", name: "Dee" };
    ({ page } = await store.createPage(
      site,
      {
        siteId: site.id,
        path: "/live",
        title: "Live",
        locale: "en",
        status: "draft",
        sections: [stack("sec_pagelivea1", ["A0", "A1", "A2"]), stack("sec_pageliveb1", ["B0"])],
      },
      { writer: { actor: dee, via: "studio" } },
    ));
    skew = 0;
  });

  /** A Durable Object's page room: presence, coordination and writes over `storage`. */
  function room(storage: OpLogStorage) {
    const node = { kind: "page" as const, id: page.id };
    const presence = new PresenceRoom({ siteId: page.siteId, node, now });
    const coord = new Coordination({
      siteId: page.siteId,
      node,
      now,
      nextSeq: () => presence.nextSeq(),
    });
    const writes = new RoomWrites({
      siteId: page.siteId,
      node,
      store: options,
      storage,
      durability: "log",
      now,
      wake: () => {},
    });
    const side = { room: presence, coord, writes, at: { siteId: page.siteId, node } };
    let batches = 0;
    const patch = (
      actor: LiveActor,
      rev: number,
      ops: PatchOp[],
      more: { batchId?: string; formsWrite?: boolean } = {},
    ) => {
      const frame = {
        schemaVersion: 1,
        kind: "patch",
        rev,
        ops,
        clientId: `tab-${actor.name}`,
        batchId: more.batchId ?? `tab-${actor.name}:s1:${++batches}`,
      } as LivePatchFrame;
      const sender = {
        actor,
        connId: `conn-${actor.name}`,
        access: "edit" as const,
        coordination: true,
        formsWrite: more.formsWrite === true,
      };
      return patchInRoom(side, sender, frame);
    };
    /** An agent's `patch_draft` through the room, answered once its op is durable. */
    const agent = async (rev: number, ops: PatchOp[]) => {
      const request: RoomWriteRequest = {
        requestId: `rw_page${String(++batches).padStart(13, "0")}`,
        actor: BOT,
        writer: { actor: { kind: "agent", id: BOT.id, name: BOT.name }, scopes: ["*"] },
        client: "mcp test",
        tool: "patch_draft",
        args: { siteId: page.siteId, pageId: page.id, rev, ops },
        formsWrite: false,
        at: { siteId: page.siteId, node },
      };
      let done = false;
      const answer = writes.write(request).finally(() => {
        done = true;
      });
      const before = writes.pending;
      await vi.waitFor(() => expect(done || writes.pending > before).toBe(true));
      // The reply waits for the flush (250 ms on the room's clock).
      skew += 300;
      await writes.tick();
      return answer;
    };
    const frames = (): LivePagePatchedFrame[] => {
      writes.flushFields();
      return pageFrames(writes, () => presence.nextSeq());
    };
    const checkpoint = async () => {
      skew += 2_100;
      await writes.tick();
    };
    return { writes, patch, agent, frames, checkpoint };
  }

  const auditRows = () =>
    sql.all<{ seq: number; actor_id: string; channel: string; tool: string }>(
      "SELECT seq, actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY id",
      [page.id],
    );

  it("takes two people's and an agent's edits of different components at once: no 409, one draft", async () => {
    const r = room(memoryLog().storage);
    await r.writes.ready();
    const v0 = r.writes.pages.version as number;
    expect(v0).toBe(0);
    // All three read the same draft; nobody waits for anybody.
    expect(await r.patch(ADA, v0, [setText(0, 0, "A0 by Ada")])).toBeUndefined();
    expect(await r.patch(BOB, v0, [setText(1, 0, "B0 by Bob")])).toBeUndefined();
    const bot = await r.agent(page.rev, [setText(0, 2, "A2 by Bot")]);
    expect(bot).toMatchObject({ status: "applied", seq: 3, pending: true });
    const frames = r.frames();
    expect(frames.map((f) => [f.rev, f.actor.id])).toEqual([
      [1, ADA.id],
      [2, BOB.id],
      [3, BOT.id],
    ]);
    expect(frames[1]).toMatchObject({ clientId: "tab-Bob", batchId: "tab-Bob:s1:2" });
    // A tab that applies the frames in order holds the room's draft.
    let tab = page;
    for (const f of frames) tab = applyPatch(tab, f.ops as PatchOp[]) as Page;
    for (const [s, id, text] of [
      [0, "h0", "A0 by Ada"],
      [1, "h0", "B0 by Bob"],
      [0, "h2", "A2 by Bot"],
    ] as const) {
      expect(textOf(tab, s, id)).toBe(text);
      expect(textOf(r.writes.pages.draft as Page, s, id)).toBe(text);
    }
    expect(r.writes.pages.version).toBe(3);
    await r.checkpoint();
    const saved = (await store.getPage(page.id)) as Page;
    expect(saved.rev).toBe(page.rev + 1);
    expect([textOf(saved, 0, "h0"), textOf(saved, 1, "h0"), textOf(saved, 0, "h2")]).toEqual([
      "A0 by Ada",
      "B0 by Bob",
      "A2 by Bot",
    ]);
    expect(await auditRows()).toEqual([
      { seq: 1, actor_id: ADA.id, channel: "studio", tool: "page_patch" },
      { seq: 2, actor_id: BOB.id, channel: "studio", tool: "page_patch" },
      { seq: 3, actor_id: BOT.id, channel: "mcp", tool: "patch_draft" },
    ]);
  });

  it("keeps the last write of the same property, and refuses an edit a structural change took", async () => {
    const r = room(memoryLog().storage);
    await r.writes.ready();
    expect(await r.patch(ADA, 0, [setText(0, 1, "A1 by Ada")])).toBeUndefined();
    expect(await r.patch(BOB, 0, [setText(0, 1, "A1 by Bob")])).toBeUndefined();
    expect(textOf(r.writes.pages.draft as Page, 0, "h1")).toBe("A1 by Bob");
    // Cal removes h2; Ada, still at version 2, edits it: structure wins, with the pointer.
    const remove: PatchOp[] = [
      { op: "remove", path: "/sections/0/components/0/children/2" },
      { op: "remove", path: "/sections/0/components/3" },
    ];
    expect(await r.patch(CAL, 2, remove)).toBeUndefined();
    const refused = await r.patch(ADA, 2, [setText(0, 2, "A2 by Ada")]);
    expect(refused).toMatchObject({ kind: "rejected", code: "structure_changed" });
    expect(JSON.stringify(refused)).toContain("/sections/0/components/3");
    // Other parts of the same stale version still rebase.
    expect(await r.patch(ADA, 2, [setText(0, 0, "A0 by Ada")])).toBeUndefined();
    expect(r.frames().map((f) => f.rev)).toEqual([1, 2, 3, 4]);
  });

  it("answers a resent batch with its first answer and applies it once", async () => {
    const log = memoryLog();
    const r = room(log.storage);
    await r.writes.ready();
    const op = [setText(0, 0, "Once")];
    expect(await r.patch(ADA, 0, op, { batchId: "tab-Ada:s1:7" })).toBeUndefined();
    // Not durable yet: the resend is told nothing (the pagePatched follows).
    expect(await r.patch(ADA, 0, op, { batchId: "tab-Ada:s1:7" })).toBeUndefined();
    const [frame] = r.frames();
    expect(frame).toMatchObject({ rev: 1, batchId: "tab-Ada:s1:7" });
    // After it went out, the resend gets the same commit again.
    expect(await r.patch(ADA, 0, op, { batchId: "tab-Ada:s1:7" })).toMatchObject({
      kind: "pagePatched",
      rev: 1,
      batchId: "tab-Ada:s1:7",
      actor: { id: ADA.id },
    });
    expect([...log.kept.entries.values()].filter((e) => e.tool === "page_patch")).toHaveLength(1);
    // A refused batch is refused again, the same way.
    const bad = [setText(0, 9, "nowhere")];
    const first = await r.patch(ADA, 1, bad, { batchId: "tab-Ada:s1:8" });
    expect(first).toMatchObject({ kind: "rejected" });
    const again = await r.patch(ADA, 1, bad, { batchId: "tab-Ada:s1:8" });
    expect(again).toMatchObject({
      kind: "rejected",
      code: (first as { code: string }).code,
      issues: (first as { issues: unknown }).issues,
    });
    expect(r.writes.pages.version).toBe(1);
  });

  it("refuses a Form from a person without forms:write, takes it from one who holds it", async () => {
    const r = room(memoryLog().storage);
    await r.writes.ready();
    const add: PatchOp[] = [{ op: "add", path: "/sections/-", value: contact() }];
    expect(await r.patch(ADA, 0, add)).toMatchObject({
      kind: "rejected",
      code: "missing_scope",
    });
    expect(r.writes.pages.version).toBe(0);
    expect(await r.patch(BOB, 0, add, { formsWrite: true })).toBeUndefined();
    expect((r.writes.pages.draft as Page).sections.map((s) => s.id)).toContain("sec_pagecontact1");
  });

  it("sequences a whole-page REST save as the person's patch: no 409 because others edited", async () => {
    const r = room(memoryLog().storage);
    await r.writes.ready();
    expect(await r.patch(BOB, 0, [setText(1, 0, "B0 by Bob")])).toBeUndefined();
    // Cal's client read the stored page (rev r0) and saves it whole with one heading changed.
    const sent = structuredClone(page);
    ((sent.sections[0] as SurfaceSection).components[1] as Component).props = {
      text: "A0 by Cal",
      level: 2,
    };
    let done = false;
    const saving = r.writes.pages
      .save({ page: sent, actor: CAL, formsWrite: false })
      .finally(() => {
        done = true;
      });
    await vi.waitFor(async () => {
      await r.writes.tick();
      expect(done).toBe(true);
    });
    const answer = await saving;
    expect(answer).toMatchObject({ status: "saved", pending: false, page: { rev: page.rev + 1 } });
    const saved = (await store.getPage(page.id)) as Page;
    expect([textOf(saved, 0, "h0"), textOf(saved, 1, "h0")]).toEqual(["A0 by Cal", "B0 by Bob"]);
    expect(r.frames().map((f) => [f.rev, f.actor.id])).toEqual([
      [1, BOB.id],
      [2, CAL.id],
    ]);
    // A save from a rev the room never held is the store's conflict; a path change is the store's.
    const stale = await r.writes.pages.save({
      page: { ...sent, rev: page.rev - 1 },
      actor: CAL,
      formsWrite: false,
    });
    expect(stale).toMatchObject({ status: "refused", refusal: { kind: "conflict" } });
    const moved = await r.writes.pages.save({
      page: { ...saved, path: "/moved" },
      actor: CAL,
      formsWrite: false,
    });
    expect(moved).toEqual({ status: "store" });
  });

  it("refuses a REST save whose part a structural change took, as a 409 with the pointers", async () => {
    const r = room(memoryLog().storage);
    await r.writes.ready();
    const remove: PatchOp[] = [
      { op: "remove", path: "/sections/0/components/0/children/2" },
      { op: "remove", path: "/sections/0/components/3" },
    ];
    expect(await r.patch(BOB, 0, remove)).toBeUndefined();
    const sent = structuredClone(page);
    ((sent.sections[0] as SurfaceSection).components[3] as Component).props = {
      text: "A2 by Cal",
      level: 2,
    };
    const answer = await r.writes.pages.save({ page: sent, actor: CAL, formsWrite: false });
    expect(answer).toMatchObject({
      status: "refused",
      refusal: { kind: "conflict", expectedRev: page.rev, issues: [{ code: "removed" }] },
    });
  });

  it("never moves a client's version back: across a checkpoint, a crash, and a room with no log", async () => {
    const log = memoryLog();
    const first = room(log.storage);
    await first.writes.ready();
    expect(await first.patch(ADA, 0, [setText(0, 0, "one")])).toBeUndefined();
    expect(first.frames().map((f) => f.rev)).toEqual([1]);
    await first.checkpoint();
    expect((await store.getPage(page.id))?.rev).toBe(page.rev + 1);
    // After the checkpoint the next commit goes on from there.
    expect(await first.patch(BOB, 1, [setText(1, 0, "two")])).toBeUndefined();
    expect(first.frames().map((f) => f.rev)).toEqual([2]);
    // The object is evicted with op 2 in its storage only; the rebuilt room applies it again.
    const second = room(log.storage);
    await second.writes.ready();
    expect(second.writes.pages.version).toBe(2);
    expect(textOf(second.writes.pages.draft as Page, 1, "h0")).toBe("two");
    // A tab still at version 1 (from before the crash) is rebased, and the version goes on.
    expect(await second.patch(ADA, 1, [setText(0, 1, "three")])).toBeUndefined();
    expect(second.frames().map((f) => f.rev)).toEqual([3]);
    await second.checkpoint();
    // A room with no log (Node after a restart, or a quiet room) starts from the audit's seq.
    const third = room(memoryLog().storage);
    await third.writes.ready();
    expect(third.writes.pages.version).toBe(3);
    expect(await third.patch(BOB, 3, [setText(0, 2, "four")])).toBeUndefined();
    expect(third.frames().map((f) => f.rev)).toEqual([4]);
  });
});
