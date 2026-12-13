/**
 * RFC-0059 3a-B2 (#766): `cloudhal gc --move-bodies` on the project's store, and with `--remote`
 * against an in-process admin API (`POST /api/admin/gc/move-bodies`) with the deployment token.
 * The sites' bodies are moved to the old global key first, as a site from before B2 holds them.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import { globalBodyKey, nodeBodyPrefix, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { type BlobStore, MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { describeMoveBodies, moveBodiesCommand } from "../src/commands/gc-move.ts";
import { writeProjectConfig } from "../src/index.ts";

const TOKEN = "t".repeat(40);
const person = { kind: "human" as const, id: "user_gcmove0001", name: "Owner" };
const quiet = { log: () => {} };

/** Moves every site-keyed body of `siteId` to the global key; the number moved. */
async function toGlobal(blobs: BlobStore, siteId: string): Promise<number> {
  const prefix = nodeBodyPrefix(siteId);
  const keys = await blobs.list(prefix);
  for (const key of keys) {
    const hash = key.slice(prefix.length, -".json".length);
    await blobs.put(globalBodyKey(hash), (await blobs.get(key)) as Uint8Array);
    await blobs.delete(key);
  }
  return keys.length;
}

describe("cloudhal gc --move-bodies (RFC-0059 3a-B2)", () => {
  let projectDir: string;
  let siteId: string;
  let moved: number;

  beforeAll(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-gc-move-"));
    const local = await openLocalStore(path.join(projectDir, ".cloudhal"));
    const site = await seedStarterSite(local.store, { name: "Move", slug: "move" });
    siteId = site.id;
    await local.store.createSnapshot(site.id, { actor: person, reason: "manual" });
    moved = await toGlobal(local.blobs, site.id);
    await local.close();
    await writeProjectConfig(projectDir, { siteId, dataDir: ".cloudhal" });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await rm(projectDir, { recursive: true, force: true });
  });

  const siteKeys = async () => {
    const local = await openLocalStore(path.join(projectDir, ".cloudhal"));
    try {
      return {
        site: (await local.blobs.list(nodeBodyPrefix(siteId))).length,
        global: (await local.blobs.list("nodes/")).filter(
          (k) => !k.startsWith(nodeBodyPrefix(siteId)),
        ).length,
      };
    } finally {
      await local.close();
    }
  };

  it("--dry-run counts what it would copy and copies nothing", async () => {
    expect(moved).toBeGreaterThan(2);
    const r = await moveBodiesCommand({ projectDir, dryRun: true, ...quiet });
    expect(r).toMatchObject({ where: "local", siteId, dryRun: true });
    expect(r.counts).toEqual({ copied: moved, present: 0, missing: 0 });
    expect(describeMoveBodies(r)).toMatch(
      new RegExp(`^local \\(dry run: nothing copied\\): move-bodies ${siteId}: ${moved} to copy`),
    );
    expect(await siteKeys()).toEqual({ site: 0, global: moved });
  });

  it("copies the site's bodies under its key, keeps the global ones, prints the counts", async () => {
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(projectDir);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await main(["gc", "--move-bodies", "--site", siteId])).toBe(0);
      const printed = out.mock.calls.map((c) => String(c[0]));
      expect(printed.at(-1)).toBe(
        `local: move-bodies ${siteId}: ${moved} copied, 0 already there, 0 missing in 1 run`,
      );
      expect(await siteKeys()).toEqual({ site: moved, global: moved });
      // Again: every body is there already.
      expect(await main(["gc", "--move-bodies"])).toBe(0);
      expect(String(out.mock.calls.at(-1)?.[0])).toContain(`0 copied, ${moved} already there`);
      await expect(main(["export", "--move-bodies"])).rejects.toThrow(/--move-bodies/);
    } finally {
      out.mockRestore();
      cwd.mockRestore();
    }
  });

  it("--remote runs on the deployment until the pass is done", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Remote", slug: "remote" });
    // Snapshots of a page's versions: more bodies than one free-plan run copies.
    let page = (await store.listPages(site.id))[0];
    if (!page) throw new Error("no page");
    for (let i = 0; i < 12; i++) {
      page = await store.updatePage({ ...page, title: `Version ${i}` });
      await store.createSnapshot(site.id, { actor: person, reason: "manual" });
    }
    const n = await toGlobal(blobs, site.id);
    // The free plan's budget: a few bodies a run, so the CLI calls again while `more`.
    const app = createApi({
      store,
      admin: { deployToken: TOKEN, storage: { sql, blobs }, gc: { gc: undefined, paid: false } },
    });
    const calls: string[] = [];
    const f = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
      return app.fetch(new Request(input, init));
    }) as typeof fetch;
    const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-gc-move-remote-"));
    try {
      await writeProjectConfig(dir, { siteId: site.id, dataDir: ".cloudhal" });
      const deployDir = path.join(dir, ".cloudhal", "deploy");
      await mkdir(deployDir, { recursive: true });
      await writeFile(
        path.join(deployDir, "state.json"),
        JSON.stringify({ name: "remote", adminUrl: "https://remote-admin.example" }),
      );
      await writeFile(
        path.join(deployDir, "secrets.json"),
        JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: TOKEN }),
      );
      const dry = await moveBodiesCommand({
        projectDir: dir,
        remote: true,
        dryRun: true,
        fetch: f,
        ...quiet,
      });
      expect(dry.counts).toEqual({ copied: n, present: 0, missing: 0 });
      expect((await blobs.list(nodeBodyPrefix(site.id))).length).toBe(0);
      calls.length = 0;
      const r = await moveBodiesCommand({ projectDir: dir, remote: true, fetch: f, ...quiet });
      expect(r).toMatchObject({ where: "remote", siteId: site.id, dryRun: false });
      expect(r.counts).toEqual({ copied: n, present: 0, missing: 0 });
      expect(r.runs).toBeGreaterThan(1);
      expect(calls).toEqual(Array(r.runs).fill("POST /api/admin/gc/move-bodies"));
      expect((await blobs.list(nodeBodyPrefix(site.id))).length).toBe(n);
      expect((await blobs.list("nodes/")).length).toBe(2 * n);

      await expect(
        moveBodiesCommand({
          projectDir: dir,
          remote: true,
          fetch: f,
          siteId: "site_nothere1",
          ...quiet,
        }),
      ).rejects.toThrow(/site site_nothere1 not found/);
      const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
      const post = (body: unknown, headers: Record<string, string> = auth) =>
        app.fetch(
          new Request("https://remote-admin.example/api/admin/gc/move-bodies", {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          }),
        );
      expect((await post({ siteId: "../x" })).status).toBe(400);
      expect((await post({})).status).toBe(400);
      expect((await post({ siteId: site.id, dryRun: true, from: "zz" })).status).toBe(400);
      expect((await post({ siteId: site.id }, { "content-type": "application/json" })).status).toBe(
        401,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
