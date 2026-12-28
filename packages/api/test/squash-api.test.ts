/** RFC-0059 §4.4 over REST (#677): what Studio and other clients get for a folded snapshot. */
import { PEOPLE_ONLY_OWNERSHIP, roleScopes } from "@cloudhal/agent-runtime";
import { SiteGraphStore } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { foldedSession, person } from "../../core-ts/src/testing-squash-kit.ts";
import { createApi } from "../src/app.ts";
import type { StaffService } from "../src/auth.ts";

describe("squashed snapshots over REST", () => {
  let app: ReturnType<typeof createApi>;
  let s: Awaited<ReturnType<typeof foldedSession>>;

  beforeEach(async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    s = await foldedSession({ sql: () => sql, blobs: () => blobs }, "rest");
    app = createApi({
      store,
      preview: { secret: "preview-secret-for-the-squash-test" },
      staff: { ownership: PEOPLE_ONLY_OWNERSHIP } as unknown as StaffService,
      resolvePrincipal: async () => ({
        actor: person,
        scopes: roleScopes("administrator"),
        person: { id: person.id, userId: "u-1", role: "administrator", name: "Halil" },
      }),
    });
  });

  async function call(method: string, path: string, body?: unknown) {
    const res = await app.request(`/api/sites/${s.w.siteId}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("the list and one snapshot show the header with squashedInto", async () => {
    const list = (await call("GET", "/snapshots")).body as unknown as Record<string, unknown>[];
    expect(list.map((x) => x.squashedInto)).toEqual([undefined, undefined, undefined, s.c, s.c]);
    const one = await call("GET", `/snapshots/${s.a}`);
    expect(one).toMatchObject({ status: 200, body: { schemaVersion: 2, squashedInto: s.c } });
    const v1 = await call("GET", "/snapshots?include=nodes");
    expect(v1.status).toBe(200);
    expect(JSON.stringify(v1.body)).not.toContain(`"id":"${s.a}"`);
  });

  it("everything that needs its nodes is 409 snapshot_squashed and names the target", async () => {
    const page = await s.w.page();
    for (const [method, path, body] of [
      ["GET", `/snapshots/${s.a}?include=nodes`],
      ["GET", `/snapshots/${s.a}/refs`],
      ["GET", `/snapshots/${s.a}/nodes/${page.id}`],
      ["GET", `/snapshots/${s.a}/diff/${s.live}`],
      ["GET", `/snapshots/${s.live}/diff/${s.a}?menus=1`],
      ["GET", `/pending/forms?snapshotId=${s.a}`],
      ["POST", `/snapshots/${s.a}/publish`],
      ["POST", `/snapshots/${s.a}/rollback`],
      ["POST", "/preview-links", { target: { snapshot: s.a } }],
    ] as [string, string, unknown?][])
      expect(await call(method, path, body), `${method} ${path}`).toMatchObject({
        status: 409,
        body: {
          error: "snapshot_squashed",
          details: { snapshotId: s.a, squashedInto: s.c },
        },
      });
    expect((await s.w.site()).publishedSnapshotId).toBe(s.live);
  });

  it("a rollback goes to the target once its id is confirmed", async () => {
    const path = `/snapshots/${s.a}/rollback`;
    expect((await call("POST", path, { confirmSquashedInto: 1 })).status).toBe(400);
    expect((await call("POST", path, { confirmSquashedInto: s.live })).status).toBe(409);
    const whole = `/snapshots/${s.c}/rollback`;
    expect((await call("POST", whole, { confirmSquashedInto: s.live })).status).toBe(400);
    const done = await call("POST", path, { confirmSquashedInto: s.c });
    expect(done).toMatchObject({ status: 200, body: { site: { publishedSnapshotId: s.c } } });
    const again = await call("POST", path, { confirmSquashedInto: s.c });
    expect(again).toMatchObject({ status: 400 });
    expect(JSON.stringify(again.body)).toContain("live already");
  });
});
