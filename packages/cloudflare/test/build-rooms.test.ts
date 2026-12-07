/**
 * RFC-0020 §6 build events as frames of RFC-0058's page rooms: the hub publishes a change to the
 * page's `WorkspaceRoom` and a Build view stream on another isolate hears it; `BuildRoom` only
 * forwards a previous version's posts. Fake runtime (`live-fakes.ts`); `live-rooms-workerd.test.ts`
 * runs the same on workerd.
 */
import { BUILD_VIEWER_LIMIT, type BuildChange, BuildViewerLimitError } from "@cloudhal/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildRoom, createDurableBuildHub } from "../src/build-rooms.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import { FakeNamespace, fakeRuntime } from "./live-fakes.ts";

type Page = BuildChange extends infer C ? (C extends { page: infer P } ? P : never) : never;

const SITE = "site_abc12345";
const page = { id: "page_home00001", rev: 3, title: "Home", sections: [] } as unknown as Page;
const agent = { kind: "agent" as const, id: "agent_builder001", name: "Builder" };
const ref = { siteId: SITE, pageId: page.id };

function setup() {
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  return { rooms, ns: rooms.asNamespace() };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T15:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("build events in page rooms", () => {
  it("publishes from one isolate to viewers on another, in the page's room, per site", async () => {
    const { rooms, ns } = setup();
    const writer = createDurableBuildHub(ns, () => new Date("2026-10-15T10:00:00Z"));
    const viewer = createDurableBuildHub(ns);
    const seen: BuildChange[] = [];
    const off = await viewer.subscribe(ref, (c) => seen.push(c));
    await writer.pageChanged({ siteId: SITE, page, tool: "patch_draft", actor: agent });
    await writer.patchRejected({
      siteId: SITE,
      pageId: page.id,
      tool: "patch_draft",
      actor: agent,
      issues: [{ path: "/sections/0", message: "nope" }],
    });
    // Frames go out in the next 50 ms batch.
    expect(seen).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60);
    expect(seen.map((c) => c.kind)).toEqual(["changed", "rejected"]);
    expect(seen[0]).toMatchObject({ tool: "patch_draft", at: "2026-10-15T10:00:00.000Z" });
    expect([...rooms.states.keys()]).toEqual([`${SITE}:page:${page.id}`]);

    // Another site's page of the same id is another room.
    const other: BuildChange[] = [];
    await viewer.subscribe({ siteId: "site_other123", pageId: page.id }, (c) => other.push(c));
    await writer.pageChanged({ siteId: SITE, page, tool: "update_page", actor: agent });
    await vi.advanceTimersByTimeAsync(60);
    expect(other).toHaveLength(0);
    expect(seen).toHaveLength(3);

    off();
    await writer.pageChanged({ siteId: SITE, page, tool: "update_page", actor: agent });
    await vi.advanceTimersByTimeAsync(60);
    expect(seen).toHaveLength(3);
  });

  it("sends a retried event once, refuses a viewer past the limit and answers plain requests", async () => {
    const { rooms, ns } = setup();
    const hub = createDurableBuildHub(ns);
    const seen: BuildChange[] = [];
    await hub.subscribe(ref, (c) => seen.push(c));
    for (let i = 1; i < BUILD_VIEWER_LIMIT; i++) await hub.subscribe(ref, () => {});
    await expect(hub.subscribe(ref, () => {})).rejects.toBeInstanceOf(BuildViewerLimitError);

    const room = rooms.object(`${SITE}:page:${page.id}`);
    const headers = { "cloudhal-room": `${SITE}:page:${page.id}` };
    const post = () =>
      room.fetch(
        new Request("https://workspace-room/build", {
          method: "POST",
          headers,
          body: JSON.stringify({ id: "evt_00000001", event: { type: "CUSTOM", name: "x" } }),
        }),
      );
    expect((await post()).status).toBe(204);
    expect((await post()).status).toBe(204);
    await vi.advanceTimersByTimeAsync(60);
    const listener = rooms.states.get(`${SITE}:page:${page.id}`)?.getWebSockets("r:build")[0];
    expect(listener?.peer?.frames().filter((f) => f.kind === "build")).toHaveLength(1);
    // Other frames than build changes never reach the hub's listeners.
    expect(seen).toHaveLength(0);

    const plain = new Request("https://workspace-room/build", { headers });
    expect((await room.fetch(plain)).status).toBe(426);
    expect(
      (await room.fetch(new Request("https://workspace-room/other", { headers }))).status,
    ).toBe(404);
  });

  it("BuildRoom forwards a previous version's posts and sends its viewers away", async () => {
    const { ns } = setup();
    const seen: BuildChange[] = [];
    await createDurableBuildHub(ns).subscribe(ref, (c) => seen.push(c));
    const legacy = new BuildRoom({} as DurableObjectState, { ROOMS: ns });
    const change: BuildChange = {
      kind: "changed",
      siteId: SITE,
      page,
      tool: "patch_draft",
      actor: agent,
      at: "2026-12-07T15:00:00.000Z",
    };
    const res = await legacy.fetch(
      new Request("https://build-room/publish", { method: "POST", body: JSON.stringify(change) }),
    );
    expect(res.status).toBe(204);
    await vi.advanceTimersByTimeAsync(60);
    expect(seen).toEqual([change]);
    const old = new Request("https://build-room/subscribe", { headers: { upgrade: "websocket" } });
    expect((await legacy.fetch(old)).status).toBe(410);
    const bad = new Request("https://build-room/publish", { method: "POST", body: "{}" });
    expect((await legacy.fetch(bad)).status).toBe(400);
  });
});
