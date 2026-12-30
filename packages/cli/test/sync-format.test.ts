/**
 * RFC-0059 §5.3 (#690): `cloudhal push` / `pull` use `cloudhal.site-bundle@2` only when the
 * deployment's `GET /api/admin/features` lists it; an admin Worker from before it (no route, an
 * error, a body without `bundles`) gets and gives `@1`.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syncFeatures } from "../src/commands/sync.ts";
import { init, pullSite, pushSite, readProjectConfig } from "../src/index.ts";

const ADMIN = "https://format-admin.example.workers.dev";
const TOKEN = "test-deploy-token";
const V1 = "cloudhal.site-bundle@1";
const V2 = "cloudhal.site-bundle@2";

/** A deployment whose features answer is `features` (status and body); records every request. */
function deployment(features: { status: number; body: string }) {
  const seen: { method: string; url: URL; body?: string }[] = [];
  let pushed: { format?: string } | undefined;
  const f = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    seen.push({ method, url });
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    if (url.pathname === "/api/admin/features")
      return new Response(features.body, { status: features.status });
    if (url.pathname.endsWith("/bundle") && method === "PUT") {
      pushed = JSON.parse(String(init?.body)) as { format?: string };
      return new Response('{"ok":true}', { status: 200 });
    }
    if (url.pathname.endsWith("/bundle") && method === "GET")
      // Pull: the caller stops at this answer.
      return new Response('{"error":"not_found","message":"no"}', { status: 404 });
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  return { f, seen, pushed: () => pushed };
}

const LISTS_V2 = { status: 200, body: JSON.stringify({ features: { bundles: [V1, V2] } }) };
const OLDER: { status: number; body: string }[] = [
  { status: 404, body: '{"error":"not_found"}' },
  { status: 500, body: "oops" },
  { status: 200, body: "not json" },
  { status: 200, body: JSON.stringify({ features: { bundles: [V1] } }) },
  { status: 200, body: JSON.stringify({ features: {} }) },
  { status: 200, body: "null" },
];

describe("syncFeatures", () => {
  const auth = { authorization: `Bearer ${TOKEN}` };
  const url = new URL("/api/admin/sites/site_x/bundle", ADMIN);

  it("is @2 only when the features answer lists it", async () => {
    expect(await syncFeatures(deployment(LISTS_V2).f, url, auth)).toEqual({ format: V2 });
    for (const answer of OLDER)
      expect(await syncFeatures(deployment(answer).f, url, auth), answer.body).toEqual({
        format: V1,
        ...(answer.status === 500 ? { failed: "(500)" } : {}),
      });
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await syncFeatures(offline, url, auth)).toEqual({
      format: V1,
      failed: "(fetch failed)",
    });
  });

  it("takes imports only of the version this CLI writes, with every size (RFC-0063 §3)", async () => {
    const listing = (imports: unknown) => {
      const sync = { version: 1, pageBytes: 1_000_000, pageRows: 200, imports };
      const features = { bundles: [V1, V2], sync };
      return deployment({ status: 200, body: JSON.stringify({ features }) }).f;
    };
    const imports = { version: 1, refs: 2_000, nodes: 10_000 };
    const pages = { objects: 200 };
    expect(await syncFeatures(listing(imports), url, auth)).toEqual({
      ...{ format: V2, pages },
      imports: { limits: { bytes: 1_000_000, rows: 200, refs: 2_000 }, nodes: 10_000 },
    });
    for (const other of [
      null,
      1,
      { ...imports, version: 2 },
      { ...imports, refs: 0 },
      { version: 1 },
    ])
      expect(await syncFeatures(listing(other), url, auth)).toEqual({ format: V2, pages });
  });

  it("has pages only of the version this CLI reads (RFC-0063)", async () => {
    const listing = (sync: unknown) =>
      deployment({
        status: 200,
        body: JSON.stringify({ features: { bundles: [V1, V2], sync } }),
      }).f;
    const sync = { version: 1, pageBytes: 1_000_000, pageRows: 200 };
    expect(await syncFeatures(listing(sync), url, auth)).toEqual({
      format: V2,
      pages: { objects: 200 },
    });
    for (const other of [
      null,
      true,
      { ...sync, version: 2 },
      { ...sync, pageRows: 0 },
      { ...sync, pageRows: "200" },
      { version: 1 },
    ])
      expect(await syncFeatures(listing(other), url, auth)).toEqual({ format: V2 });
  });
});

describe("push and pull negotiate the bundle format", () => {
  let tmp: string;
  let projectDir: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-sync-format-"));
    projectDir = path.join(tmp, "site");
    await init({ dir: projectDir, name: "Sync Format" });
    const cfg = await readProjectConfig(projectDir);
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

  it("pushes @2 to a deployment that lists it, @1 to one that does not", async () => {
    const newer = deployment(LISTS_V2);
    await pushSite({ projectDir, adminUrl: ADMIN, fetch: newer.f });
    expect(newer.pushed()?.format).toBe(V2);
    const older = deployment(OLDER[0] as { status: number; body: string });
    await pushSite({ projectDir, adminUrl: ADMIN, fetch: older.f });
    expect(older.pushed()?.format).toBe(V1);
    // No answer is not an old deployment: a new one would get the whole site at once.
    const failing = deployment({ status: 503, body: "oops" });
    await expect(pushSite({ projectDir, adminUrl: ADMIN, fetch: failing.f })).rejects.toThrow(
      "asking the deployment how it takes a site failed (503); nothing was pushed",
    );
    expect(failing.pushed()).toBeUndefined();
  });

  it("asks for ?format=@2 only from a deployment that lists it", async () => {
    const bundleGet = (seen: { method: string; url: URL }[]) =>
      seen.find((s) => s.method === "GET" && s.url.pathname.endsWith("/bundle"))?.url;
    const newer = deployment(LISTS_V2);
    await expect(pullSite({ projectDir, adminUrl: ADMIN, fetch: newer.f })).rejects.toThrow(
      /pull failed \(404\)/,
    );
    expect(bundleGet(newer.seen)?.searchParams.get("format")).toBe(V2);
    const older = deployment(OLDER[0] as { status: number; body: string });
    await expect(pullSite({ projectDir, adminUrl: ADMIN, fetch: older.f })).rejects.toThrow(
      /pull failed \(404\)/,
    );
    expect(bundleGet(older.seen)?.search).toBe("");
  });
});
