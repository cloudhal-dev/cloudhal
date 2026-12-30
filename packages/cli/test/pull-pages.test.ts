/**
 * RFC-0063 §2 (#979): `cloudhal pull` against a deployment that gives a site out in pages, and
 * every pair of an older and a newer CLI and admin Worker. The deployment is the real API over
 * SQLite; an older one is the same without what it did not have.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import type { ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import {
  type BundleLimits,
  exportSite,
  importSite,
  mediaBlobKey,
  type SiteBundleV2,
  SiteGraphStore,
} from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { PNG_1X1 } from "@cloudhal/core-ts/media/fixtures";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { brief } from "../src/commands/sync.ts";
import { init, pullSite, pushSite, readProjectConfig } from "../src/index.ts";
import { person, removeTempDirs, tempDir } from "./site-fixture.ts";

const ADMIN = "https://pull-admin.example.workers.dev";
const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const V2 = "cloudhal.site-bundle@2";
const pageLimits = { bytes: 6_000, rows: 5, refs: 7 };

type Answer = (url: URL, init?: RequestInit) => Response | undefined | Promise<undefined>;

let projectDir: string;
let siteId: string;
let deployed: Awaited<ReturnType<typeof deployment>>;

async function deployment() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const seen: string[] = [];
  /** `first` may answer in the deployment's place, or do something before it does. */
  const as = (first: Answer = () => undefined, bundleLimits?: BundleLimits) => {
    const app = createApi({
      store,
      admin: { deployToken: TOKEN, storage: { sql, blobs }, pageLimits, bundleLimits },
    });
    return (async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      seen.push(`${init?.method ?? "GET"} ${url.pathname.split(`/${siteId}/`)[1] ?? url.pathname}`);
      return (await first(url, init)) ?? app.request(url.toString(), init);
    }) as typeof fetch;
  };
  return { sql, blobs, store, seen, as };
}

const notFound = () => new Response('{"error":"not_found","message":"no route"}', { status: 404 });

/** The admin Worker before the pages (0.19.0), and the one before `@2` and the features route. */
const before =
  (features: boolean): Answer =>
  (url) => {
    if (url.pathname.includes("/export")) return notFound();
    if (url.pathname !== "/api/admin/features") return undefined;
    return features
      ? Response.json({ features: { bundles: ["cloudhal.site-bundle@1", V2] } })
      : notFound();
  };

const withLocal = async <T>(
  use: (local: Awaited<ReturnType<typeof openLocalStore>>) => Promise<T>,
) => {
  const local = await openLocalStore(path.join(projectDir, ".cloudhal"));
  try {
    return await use(local);
  } finally {
    await local.close();
  }
};

/** Both sides' whole site: the bundle is what a pull has to bring. */
const local = () => withLocal((l) => exportSite(l, siteId, { format: V2 }));
const remote = () => exportSite(deployed, siteId, { format: V2 });
const parts = (b: SiteBundleV2) => ({ ...b, project: undefined });

/** Where `cloudhal pull` runs: a project of the site with a deployment's token. */
async function project(prepare: (dir: string) => Promise<void>): Promise<string> {
  const dir = path.join(await tempDir("cloudhal-pull-pages-"), "site");
  await prepare(dir);
  const cfg = await readProjectConfig(dir);
  const deploy = path.join(dir, cfg.dataDir, "deploy");
  await mkdir(deploy, { recursive: true });
  await writeFile(
    path.join(deploy, "secrets.json"),
    JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: TOKEN }),
  );
  return dir;
}

/** The same site's project on another computer: nothing in its store. */
const emptyProject = async () => {
  const cfg = await readFile(path.join(projectDir, "cloudhal.json"), "utf8");
  return project(async (dir) => {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "cloudhal.json"), cfg);
  });
};

beforeEach(async () => {
  projectDir = await project(async (dir) => {
    await init({ dir, name: "Pull Pages" });
  });
  siteId = (await readProjectConfig(projectDir)).siteId;
  deployed = await deployment();
  await pushSite({ projectDir, adminUrl: ADMIN, fetch: deployed.as() });
  // Then the site is edited there: a picture, some history, a publish.
  const { store } = deployed;
  const { asset } = await store.ingestAsset({
    siteId,
    bytes: PNG_1X1,
    filename: "pixel.png",
    uploadedBy: person,
    source: { kind: "upload" },
  });
  const entry = (await store.listContentEntries(siteId))[0] as ContentEntry;
  await store.updateContentEntry({
    ...entry,
    coverImage: { assetId: asset.id, alt: "" } as never,
  });
  for (let i = 0; i < 4; i++) {
    const page = (await store.listPages(siteId))[0] as Page;
    await store.updatePage({ ...page, title: `Edit ${i}` });
    const snapshot = await store.createSnapshot(siteId, { actor: person, reason: "manual" });
    if (i === 1) await store.publish((await store.getSite(siteId)) as Site, snapshot.id);
  }
  deployed.seen.length = 0;
}, 60_000);
afterAll(removeTempDirs);

const pull = (f: typeof fetch, replace = true) =>
  pullSite({ projectDir, adminUrl: ADMIN, fetch: f, replace });

describe("cloudhal pull (RFC-0063)", () => {
  it("reads a newer deployment in pages, media and history with it", async () => {
    await pull(deployed.as());
    expect(parts(await local())).toEqual(parts(await remote()));
    expect(deployed.seen).toEqual(
      expect.arrayContaining([
        "GET /api/admin/features",
        "GET export",
        "GET export/nodes",
        "GET export/snapshots",
        "POST export/objects",
        "GET export/ledger",
      ]),
    );
    expect(deployed.seen.some((s) => s.includes("bundle"))).toBe(false);
    const [media] = (await remote()).media ?? [];
    expect(await withLocal((l) => l.blobs.get(mediaBlobKey(siteId, media?.sha256 ?? "")))).toEqual(
      new Uint8Array(PNG_1X1),
    );
  });

  it("refuses local edits without --replace, before the history is read", async () => {
    const was = await local();
    await expect(pull(deployed.as(), false)).rejects.toThrow(/already has site .* differ/);
    expect(await local()).toEqual(was);
    expect(deployed.seen).not.toContain("GET export/snapshots");
  });

  it("starts again when the site is pushed to in between", async () => {
    let pushed = false;
    await pull(
      deployed.as(async (url) => {
        if (pushed || !url.pathname.endsWith("/export/snapshots")) return undefined;
        pushed = true;
        const bundle = await remote();
        const page = (await deployed.store.listPages(siteId))[0] as Page;
        await deployed.store.updatePage({ ...page, title: "Overwritten by the push" });
        await importSite(deployed, bundle, { mode: "replace" });
        return undefined;
      }),
    );
    expect(pushed).toBe(true);
    expect(deployed.seen.filter((s) => s === "GET export")).toHaveLength(2);
    expect(parts(await local())).toEqual(parts(await remote()));
  });

  it("an interrupted pull changes nothing, and the next one goes on", async () => {
    /** Counts the requests for bodies; the second gets `answer`: by then some are stored. */
    const counting = (answer?: () => Response) => {
      const count = { bodies: 0 };
      const fetch = deployed.as((_, init) => {
        const want = init?.method === "POST" ? String(init.body) : "";
        if (want === "" || want.includes('"bodies":[]')) return undefined;
        count.bodies++;
        return answer && count.bodies === 2 ? answer() : undefined;
      });
      return { count, fetch };
    };
    const breaks: readonly [string, () => Response][] = [
      [
        "pull stopped: fetch failed. The local site is unchanged",
        () => {
          throw new TypeError("fetch failed");
        },
      ],
      [
        "pull failed (502): Bad gateway",
        () => new Response("<h1>Bad gateway</h1>", { status: 502 }),
      ],
      ["not a page of a site", () => new Response("<h1>Hello</h1>")],
      ["not a page of a site", () => Response.json({ at: "now", lastImport: null, rows: [] })],
    ];
    for (const [message, answer] of breaks) {
      projectDir = await emptyProject();
      const { count, fetch } = counting(answer);
      const none = await withLocal((l) => l.store.listSites());
      await expect(pull(fetch)).rejects.toThrow(message);
      expect(count.bodies).toBe(2);
      expect(await withLocal((l) => l.store.listSites())).toEqual(none);
    }
    // The next one asks for the rest only.
    const again = counting();
    await pull(again.fetch);
    expect(parts(await local())).toEqual(parts(await remote()));
    projectDir = await emptyProject();
    const whole = counting();
    await pull(whole.fetch);
    expect(again.count.bodies).toBe(whole.count.bodies - 1);
  });
});

describe("an older CLI or admin Worker (RFC-0063, Compatibility)", () => {
  it("pulls the bundle from a deployment without pages", async () => {
    for (const [features, query] of [
      [true, `?format=${encodeURIComponent(V2)}`],
      [false, ""],
    ] as const) {
      projectDir = await emptyProject();
      deployed.seen.length = 0;
      let search: string | undefined;
      const older = before(features);
      await pull(
        deployed.as((url, init) => {
          if (url.pathname.endsWith("/bundle")) search = url.search;
          return older(url, init);
        }),
      );
      expect(search).toBe(query);
      expect(deployed.seen.some((s) => s.includes("export"))).toBe(false);
      expect(parts(await local())).toEqual(parts(await remote()));
    }
  });

  it("says to update a deployment whose bundle does not come", async () => {
    const was = await local();
    const older = before(true);
    for (const answer of [
      () => new Response("error code: 1102", { status: 503 }),
      () => new Response(`{"format":"${V2}","nodes":[`),
    ])
      await expect(
        pull(
          deployed.as((url, init) =>
            url.pathname.endsWith("/bundle") ? answer() : older(url, init),
          ),
        ),
      ).rejects.toThrow(/pull failed.*\n.*`cloudhal deploy`/);
    // A refusal that is not about size says only itself.
    const refused = pull(
      deployed.as((url, init) =>
        url.pathname.endsWith("/bundle") ? notFound() : older(url, init),
      ),
    );
    await expect(refused).rejects.toThrow(/^pull failed \(404\): [^\n]*$/);
    expect(await local()).toEqual(was);
  });

  it("tells an older CLI which one to install, once a site is too large for it", async () => {
    // What every CLI up to 0.19.0 does: the bundle, or `pull failed` with the start of the answer.
    const oldPull = async (f: typeof fetch) => {
      const res = await f(`${ADMIN}/api/admin/sites/${siteId}/bundle?format=${V2}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      if (!res.ok) throw new Error(`pull failed (${res.status}): ${brief(await res.text())}`);
      return (await res.json()) as SiteBundleV2;
    };
    expect(await oldPull(deployed.as())).toEqual(await remote());
    const small = { resultBytes: 1_000, calls: 10_000, memoryBytes: 1e9 };
    await expect(oldPull(deployed.as(undefined, small))).rejects.toThrow(
      /^pull failed \(413\): .*Install @cloudhal\/cli 0\.20\.0 or later.* run the command again"}$/,
    );
    // This CLI reads that site; it only meets the refusal when the features answer went missing.
    await pull(deployed.as(undefined, small));
    expect(parts(await local())).toEqual(parts(await remote()));
    const missed: Answer = (url) =>
      url.pathname === "/api/admin/features" ? new Response("oops", { status: 500 }) : undefined;
    await expect(pull(deployed.as(missed, small))).rejects.toThrow("Run `cloudhal pull` again.");
  });
});
