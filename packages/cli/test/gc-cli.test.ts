/**
 * RFC-0059 3a-C (#767): `cloudhal gc` on the project's store, and with `--remote` against an
 * in-process admin API (`GET`/`POST /api/admin/gc`) with the deployment token.
 */
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import { nodeBodyKey, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { describeGc, gcCommand } from "../src/commands/gc.ts";
import { writeProjectConfig } from "../src/index.ts";

const TOKEN = "t".repeat(40);
const person = { kind: "human" as const, id: "user_gccli00001", name: "Owner" };
const DEAD = "a".repeat(64);
const quiet = { log: () => {} };

describe("cloudhal gc (RFC-0059 3a-C)", () => {
  let projectDir: string;
  let siteId: string;
  let bodyFile: string;

  beforeAll(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-gc-"));
    const dataDir = path.join(projectDir, ".cloudhal");
    const local = await openLocalStore(dataDir);
    const site = await seedStarterSite(local.store, { name: "Sweep", slug: "sweep" });
    siteId = site.id;
    await local.store.createSnapshot(site.id, { actor: person, reason: "manual" });
    const key = nodeBodyKey(site.id, DEAD);
    await local.blobs.put(key, new TextEncoder().encode("{}"));
    await local.close();
    bodyFile = path.join(dataDir, "blobs", key);
    const old = new Date(Date.now() - 3 * 86_400_000);
    await utimes(bodyFile, old, old);
    await writeProjectConfig(projectDir, { siteId, dataDir: ".cloudhal" });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.CLOUDHAL_GC;
    await rm(projectDir, { recursive: true, force: true });
  });

  const exists = async () => {
    const { stat } = await import("node:fs/promises");
    return stat(bodyFile).then(
      () => true,
      () => false,
    );
  };

  it("--dry-run reports what would go and deletes nothing", async () => {
    process.env.CLOUDHAL_GC = "bodies:on";
    const r = await gcCommand({ projectDir, dryRun: true, ...quiet });
    expect(r).toMatchObject({ where: "local", siteId, dryRun: true });
    expect(r.report?.steps.bodies).toMatchObject({ mode: "report", candidates: 1, deleted: 0 });
    expect(describeGc(r)).toMatch(
      /^local \(dry run: nothing deleted\): gc site_\S+: buckets report/,
    );
    expect(await exists()).toBe(true);
  });

  it("a run deletes per CLOUDHAL_GC, prints one line, and a bad value is refused", async () => {
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(projectDir);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      process.env.CLOUDHAL_GC = "bodies:on";
      expect(await main(["gc", "--site", siteId])).toBe(0);
      const printed = out.mock.calls.map((c) => String(c[0]));
      // The snapshot's own bodies are under the site key too (3a-B2): examined, and kept.
      expect(printed.at(-1)).toMatch(/bodies on: \d+ examined, 1 deleted/);
      expect(await exists()).toBe(false);
      process.env.CLOUDHAL_GC = "bodies:yes";
      await expect(main(["gc"])).rejects.toThrow(/CLOUDHAL_GC: unknown mode "yes"/);
      await expect(main(["gc", "extra"])).rejects.toThrow(/usage: cloudhal gc/);
    } finally {
      out.mockRestore();
      cwd.mockRestore();
      delete process.env.CLOUDHAL_GC;
    }
  });

  it("--remote runs passes on the deployment and GET shows the report", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Remote", slug: "remote" });
    await store.createSnapshot(site.id, { actor: person, reason: "manual" });
    const app = createApi({
      store,
      admin: { deployToken: TOKEN, storage: { sql, blobs }, gc: { gc: "packs:on", paid: false } },
    });
    const calls: string[] = [];
    const f = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
      return app.fetch(new Request(input, init));
    }) as typeof fetch;
    const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-gc-remote-"));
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
      const r = await gcCommand({ projectDir: dir, remote: true, fetch: f, ...quiet });
      expect(r).toMatchObject({ where: "remote", siteId: site.id, dryRun: false });
      expect(r.report?.modes).toBe("buckets:report,packs:on,bundles:on,bodies:report,media:report");
      expect(calls[0]).toBe("POST /api/admin/gc");

      const auth = { authorization: `Bearer ${TOKEN}` };
      const shown = await app.fetch(
        new Request(`https://remote-admin.example/api/admin/gc?siteId=${site.id}`, {
          headers: auth,
        }),
      );
      expect(shown.status).toBe(200);
      const body = (await shown.json()) as { modes: string; sites: { siteId: string }[] };
      expect(body.modes).toBe("buckets:report,packs:on,bundles:on,bodies:report,media:report");
      expect(body.sites.map((s) => s.siteId)).toEqual([site.id]);

      await expect(
        gcCommand({ projectDir: dir, remote: true, fetch: f, siteId: "site_nothere1", ...quiet }),
      ).rejects.toThrow(/site site_nothere1 not found/);
      const bad = await app.fetch(
        new Request("https://remote-admin.example/api/admin/gc", {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({ siteId: "../x" }),
        }),
      );
      expect(bad.status).toBe(400);
      const anonymous = await app.fetch(new Request("https://remote-admin.example/api/admin/gc"));
      expect(anonymous.status).toBe(401);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
