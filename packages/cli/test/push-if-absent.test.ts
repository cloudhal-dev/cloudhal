/**
 * `pushSite({ ifAbsent })`, the push `cloudhal deploy` makes after uploading the Workers. On
 * 2026-11-15, a Workers Builds deploy of cloudhal.com failed: the probe for the site got 401,
 * because the new deployment token had not reached the edge yet. It was read as "absent", and
 * the bootstrap PUT that followed got 409 for the site the deployment had. Only the deployment's
 * list of sites answers the probe now (#928), or, on one from before that route, the bundle's 200
 * and 404; a 401 is retried by `whileTokenPropagates`. A bootstrap 409 for that site is "already
 * deployed".
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import { SiteGraphStore } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { whileTokenPropagates } from "../src/commands/deploy/resources.ts";
import { init, pushSite, readProjectConfig } from "../src/index.ts";

const ADMIN = "https://push-admin.example.workers.dev";
const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const CONFLICT = JSON.stringify({
  error: "conflict",
  message:
    'target already has site site_x with different content (1 node(s) differ: n1); pull first or pass mode "replace"',
  details: { differing: ["n1"] },
});

type Call = { method: string; path: string };

const NO_ROUTE = '{"error":"not_found","message":"no route for GET /api/admin/sites"}';

/**
 * A fetch that answers the bundle probe with `probes` in turn and the bundle PUT with `put`, as a
 * deployment without `GET /api/admin/sites` does, or with `list`'s answers to that, in turn.
 */
function stub(
  probes: number[],
  put: { status: number; body: string },
  list: readonly { status: number; body: string }[] = [{ status: 404, body: NO_ROUTE }],
) {
  const calls: Call[] = [];
  const lists = [...list];
  const queue = [...probes];
  const f = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname });
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    if (url.pathname === "/api/admin/sites") {
      const next = (lists.length > 1 ? lists.shift() : lists[0]) as (typeof list)[number];
      return new Response(next.body, { status: next.status });
    }
    if (url.pathname.endsWith("/bundle") && method === "GET") {
      const status = queue.length > 1 ? (queue.shift() as number) : (queue[0] as number);
      const body = status === 404 ? '{"error":"not_found","message":"site not found"}' : "{}";
      return new Response(status === 200 ? "{}" : body, { status });
    }
    if (url.pathname.endsWith("/bundle") && method === "PUT")
      return new Response(put.body, { status: put.status });
    // Media: the deployment has every file already.
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  const puts = () => calls.filter((c) => c.method === "PUT" && c.path.endsWith("/bundle")).length;
  const probesMade = () =>
    calls.filter((c) => c.method === "GET" && c.path.endsWith("/bundle")).length;
  return { f, puts, probesMade };
}

describe("pushSite({ ifAbsent }) after a deploy", () => {
  let tmp: string;
  let projectDir: string;
  let siteId: string;
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-push-if-absent-"));
    projectDir = path.join(tmp, "site");
    await init({ dir: projectDir, name: "Push If Absent" });
    const cfg = await readProjectConfig(projectDir);
    siteId = cfg.siteId;
    const dir = path.join(projectDir, cfg.dataDir, "deploy");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "secrets.json"),
      JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: TOKEN }),
    );
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const push = (f: typeof fetch, extra: { ifAbsent?: boolean; replace?: boolean } = {}) =>
    pushSite({ projectDir, adminUrl: ADMIN, fetch: f, log, ifAbsent: true, ...extra });

  it("retries a 401 probe while the token spreads, then leaves the deployed site alone", async () => {
    const s = stub([401, 401, 200], { status: 500, body: "must not be called" });
    lines.length = 0;
    const result = await whileTokenPropagates(() => push(s.f), { log, waitMs: 1 });
    expect(result).toEqual({ pushed: false, message: "already deployed" });
    expect(s.probesMade()).toBe(3);
    expect(s.puts()).toBe(0);
    expect(lines.join("\n")).toContain("does not accept the new token yet");
    expect(lines.join("\n")).toContain("already has this site");
  });

  it("pushes the site when the probe answers 404", async () => {
    const s = stub([404], { status: 200, body: '{"ok":true}' });
    expect(await push(s.f)).toEqual({ pushed: true, message: '{"ok":true}' });
    expect(s.puts()).toBe(1);
  });

  it("fails on any other probe answer and pushes nothing", async () => {
    for (const status of [500, 502, 403]) {
      const s = stub([status], { status: 200, body: '{"ok":true}' });
      const err = push(s.f);
      await expect(err).rejects.toThrow(`failed (${status})`);
      await expect(err).rejects.toThrow(/nothing was pushed/);
      expect(s.puts()).toBe(0);
    }
    // Not retried by whileTokenPropagates: only a 401 is the token spreading.
    const s = stub([500], { status: 200, body: "{}" });
    await expect(whileTokenPropagates(() => push(s.f), { log, waitMs: 1 })).rejects.toThrow(
      /\(500\)/,
    );
    expect(s.probesMade()).toBe(1);
  });

  const sites = (...ids: string[]) => ({
    status: 200,
    body: JSON.stringify({ sites: ids.map((id) => ({ id, slug: "s" })) }),
  });
  const landed = { status: 200, body: '{"ok":true}' };

  it("asks the list of sites, and never for a bundle, of a deployment that has it", async () => {
    const has = stub([500], landed, [
      { status: 401, body: "{}" },
      sites("site_other00001", siteId),
    ]);
    const kept = await whileTokenPropagates(() => push(has.f), { log, waitMs: 1 });
    expect(kept).toEqual({ pushed: false, message: "already deployed" });
    expect([has.probesMade(), has.puts()]).toEqual([0, 0]);
    for (const none of [sites(), sites("site_other00001")]) {
      const s = stub([500], landed, [none]);
      expect((await push(s.f)).pushed).toBe(true);
      expect([s.probesMade(), s.puts()]).toEqual([0, 1]);
    }
  });

  it("reads no failure of that list as an absent site: nothing is pushed, no bundle asked", async () => {
    const answers = [401, 403, 429, 500, 503].map((status) => ({ status, body: "no" }));
    const odd = ["", "<html></html>", "null", "{}", '{"sites":{}}', '{"sites":[{"slug":"x"}]}'];
    for (const a of [...answers, ...odd.map((body) => ({ status: 200, body }))]) {
      const s = stub([404], landed, [a]);
      const err = push(s.f);
      await expect(err, a.body).rejects.toThrow(`failed (${a.status}`);
      await expect(err).rejects.toThrow(/nothing was pushed/);
      expect([s.probesMade(), s.puts()]).toEqual([0, 0]);
    }
  });

  it("against the real API: the first push lands, the second leaves the site alone", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const app = createApi({ store, admin: { deployToken: TOKEN, storage: { sql, blobs } } });
    const calls: string[] = [];
    const f = (async (input: URL | RequestInfo, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
      return app.request(String(input), init);
    }) as typeof fetch;
    expect((await push(f)).pushed).toBe(true);
    expect((await store.getSite(siteId))?.id).toBe(siteId);
    expect(await push(f)).toEqual({ pushed: false, message: "already deployed" });
    expect(calls.filter((c) => c === `GET /api/admin/sites/${siteId}/bundle`)).toEqual([]);
    expect(calls.filter((c) => c.startsWith("PUT") && c.endsWith("/bundle"))).toHaveLength(1);
    await sql.close();
  });

  const CHANGED = {
    status: 409,
    body: JSON.stringify({
      error: "site_changed",
      message: "site site_x changed while it was being imported: …",
      details: { siteId: "site_x", nodes: ["n1", "n2", "n3", "n4", "n5", "n6"], total: 7 },
    }),
  };

  it("names the nodes edited while a push was applied, and what to do (site_changed)", async () => {
    for (const replace of [false, true]) {
      const error = await push(stub([], CHANGED).f, { ifAbsent: false, replace }).catch(
        (e: unknown) => e as Error,
      );
      expect((error as Error).message).toBe(
        "the site was edited on the deployment while the push was being applied: 7 node(s) changed (n1, n2, n3, n4, n5, …). None of its content was overwritten.\nRun `cloudhal pull` to bring those edits here first, or `cloudhal push --replace` again to overwrite them.",
      );
    }
    // On a first deploy the site arrived meanwhile: it is the deployment's, as with `conflict`.
    expect(await push(stub([404], CHANGED).f)).toEqual({
      pushed: false,
      message: "already deployed",
    });
  });

  it("takes a bootstrap 409 for the same site as already deployed", async () => {
    const s = stub([404], { status: 409, body: CONFLICT });
    lines.length = 0;
    expect(await push(s.f)).toEqual({ pushed: false, message: "already deployed" });
    expect(lines.join("\n")).toContain("already has this site");
  });

  it("keeps the divergence error for `cloudhal push` (no ifAbsent)", async () => {
    const s = stub([], { status: 409, body: CONFLICT });
    await expect(push(s.f, { ifAbsent: false })).rejects.toThrow(/diverged from your local copy/);
    expect(s.probesMade()).toBe(0);
    // Other 409s under ifAbsent are still errors.
    const other = stub([404], {
      status: 409,
      body: '{"error":"schedules_running","message":"a release is running"}',
    });
    await expect(push(other.f)).rejects.toThrow(/a release is running/);
  });
});
