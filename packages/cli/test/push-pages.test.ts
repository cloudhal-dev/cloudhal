/**
 * RFC-0063 §3 (#986): `cloudhal push` to a deployment that takes a site in pages, and every pair of
 * an older and a newer CLI and admin Worker. The deployment is the real API over SQLite; an older
 * one is the same without what it did not have.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import type { Page, Site } from "@cloudhal/core-contracts";
import {
  exportSite,
  mediaBlobKey,
  type SiteBundleFormat,
  type SiteBundleV2,
  SiteGraphStore,
} from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { PNG_1X1 } from "@cloudhal/core-ts/media/fixtures";
import { ReleaseService } from "@cloudhal/core-ts/releases";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { init, pushSite, readProjectConfig, type SyncOptions } from "../src/index.ts";
import { person, removeTempDirs, tempDir } from "./site-fixture.ts";

const ADMIN = "https://push-admin.example.workers.dev";
const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const V1 = "cloudhal.site-bundle@1";
const V2 = "cloudhal.site-bundle@2";
const pageLimits = { bytes: 6_000, rows: 5, refs: 7 };

type Answer = (
  what: string,
  body: string | undefined,
) => Response | undefined | Promise<Response | undefined>;

let projectDir: string;
let siteId: string;
let there: Awaited<ReturnType<typeof deployment>>;

async function deployment() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const app = createApi({
    store,
    admin: { deployToken: TOKEN, storage: { sql, blobs }, pageLimits },
  });
  /** `imports/<id>/nodes` is written `imports/nodes`. */
  const seen: string[] = [];
  /** `first` may answer in the deployment's place, or do something before it does. */
  const as = (first: Answer = () => undefined) =>
    (async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input));
      const route = url.pathname.split(`/${siteId}/`)[1] ?? url.pathname.replace("/api/admin/", "");
      const what = `${init?.method ?? "GET"} ${route.replace(/imp_[0-9a-f]+\//, "")}`;
      seen.push(what);
      const body = typeof init?.body === "string" ? init.body : undefined;
      const headers = new Headers(init?.headers);
      // As `fetch` does on the way out.
      if (init?.body instanceof Uint8Array) headers.set("content-length", `${init.body.length}`);
      return (await first(what, body)) ?? app.request(url.toString(), { ...init, headers });
    }) as typeof fetch;
  return { sql, blobs, store, seen, as };
}

const notFound = () => new Response('{"error":"not_found","message":"no route"}', { status: 404 });

/** The admin Worker before this change: with pages to read (`sync`), before those, before `@2`. */
const before =
  (features: object | undefined): Answer =>
  (what) => {
    if (what.includes(" imports") || (!features && what.includes(" export"))) return notFound();
    if (what !== "GET features") return undefined;
    return features ? Response.json({ features }) : notFound();
  };
const SYNC = { version: 1, pageBytes: pageLimits.bytes, pageRows: pageLimits.rows };
const OLDER: readonly [object | undefined, SiteBundleFormat][] = [
  [{ bundles: [V1, V2], sync: SYNC }, V2],
  [{ bundles: [V1, V2] }, V2],
  [undefined, V1],
];

const withLocal = async <T>(use: (local: LocalStore) => Promise<T>) => {
  const local = await openLocalStore(path.join(projectDir, ".cloudhal"));
  try {
    return await use(local);
  } finally {
    await local.close();
  }
};
const here = () => withLocal((l) => exportSite(l, siteId, { format: V2 }));
const remote = () => exportSite(there, siteId, { format: V2 });
const parts = (b: SiteBundleV2) => ({ ...b, project: undefined, exportedAt: undefined });

const editHere = (title: string) =>
  withLocal(async ({ store }) => {
    const page = (await store.listPages(siteId))[0] as Page;
    return store.updatePage({ ...page, title });
  });

const lines: string[] = [];
const push = (f: typeof fetch, extra: Partial<SyncOptions> & { ifAbsent?: boolean } = {}) =>
  pushSite({ projectDir, adminUrl: ADMIN, fetch: f, log: (l) => lines.push(l), ...extra });

/** The hashes a request sent. */
const objectsOf = (body: string | undefined): string[] => {
  const { bodies = [], buckets = [] } = JSON.parse(body ?? "{}") as Record<
    string,
    { hash: string }[] | undefined
  >;
  return [...bodies, ...buckets].map((o) => o.hash);
};

beforeEach(async () => {
  lines.length = 0;
  projectDir = path.join(await tempDir("cloudhal-push-pages-"), "site");
  await init({ dir: projectDir, name: "Push Pages" });
  const cfg = await readProjectConfig(projectDir);
  siteId = cfg.siteId;
  const dir = path.join(projectDir, cfg.dataDir, "deploy");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "secrets.json"), JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: TOKEN }));
  await withLocal(async ({ store }) => {
    await store.ingestAsset({
      siteId,
      bytes: PNG_1X1,
      filename: "pixel.png",
      uploadedBy: person,
      source: { kind: "upload" },
    });
    for (let i = 0; i < 3; i++) {
      const page = (await store.listPages(siteId))[0] as Page;
      await store.updatePage({ ...page, title: `Edit ${i}` });
      const snapshot = await store.createSnapshot(siteId, { actor: person, reason: "manual" });
      if (i === 1) await store.publish((await store.getSite(siteId)) as Site, snapshot.id);
    }
  });
  there = await deployment();
}, 60_000);
afterAll(removeTempDirs);

describe("cloudhal push (RFC-0063)", () => {
  it("writes a newer deployment in pages, media and history with it", async () => {
    const { pushed, message } = await push(there.as());
    expect(pushed).toBe(true);
    const nodes = (await here()).nodes.length;
    expect(JSON.parse(message)).toMatchObject({
      siteId,
      nodes: { inserted: nodes, deleted: 0, unchanged: false },
    });
    expect(lines.at(-1)).toBe(`pushed: ${message}`);
    expect(parts(await remote())).toEqual(parts(await here()));
    const [media] = (await here()).media ?? [];
    expect(await there.blobs.get(mediaBlobKey(siteId, media?.sha256 ?? ""))).toEqual(
      new Uint8Array(PNG_1X1),
    );
    expect(there.seen).toEqual(
      expect.arrayContaining(["POST imports", "PUT imports/nodes", "POST imports/commit"]),
    );
    expect(there.seen.some((s) => s.includes("bundle"))).toBe(false);

    // Again: nothing is sent.
    there.seen.length = 0;
    expect(JSON.parse((await push(there.as())).message)).toMatchObject({
      nodes: { inserted: 0, deleted: 0, unchanged: true },
      snapshots: 0,
      blobs: 0,
    });
    expect(there.seen).not.toContain("PUT imports/snapshots");
  });

  it("stopped at each request in turn: the site waits for the last, no object goes twice", async () => {
    const sent: string[] = [];
    const whole = parts(await here());
    // Every request before the commit fails once: on its way there, then its answer on the way back.
    let at = 0;
    for (let done = false; !done; at++) {
      let n = 0;
      const stopsHere = () => n === Math.floor(at / 2);
      const f = there.as((what, body) => {
        if (stopsHere() && at % 2 === 0 && what !== "POST imports/commit")
          throw new TypeError("fetch failed");
        if (what === "PUT imports/objects") sent.push(...objectsOf(body));
        return undefined;
      });
      const lossy = (async (input: URL, init?: RequestInit) => {
        const res = await f(input, init);
        if (stopsHere() && at % 2 === 1 && !String(input).endsWith("/commit"))
          throw new TypeError("fetch failed");
        n++;
        return res;
      }) as typeof fetch;
      const error = await push(lossy).then(
        () => undefined,
        (e: Error) => e,
      );
      done = error === undefined;
      if (error) {
        expect(error.message).toMatch(/fetch failed/);
        expect(await there.store.getSite(siteId)).toBeUndefined();
      }
    }
    expect(at).toBeGreaterThan(20);
    expect(parts(await remote())).toEqual(whole);
    expect(sent.length).toBeGreaterThan(10);
    expect(sent).toHaveLength(new Set(sent).size);
  }, 60_000);

  it("a commit whose answer got lost: says so, and the next push has nothing to do", async () => {
    const f = there.as();
    const lost = (async (input: URL, init?: RequestInit) => {
      const res = await f(input, init);
      if (String(input).endsWith("/commit")) throw new TypeError("fetch failed");
      return res;
    }) as typeof fetch;
    await expect(push(lost)).rejects.toThrow(
      "push stopped: fetch failed. The site there is either unchanged or complete; run `cloudhal push` again.",
    );
    expect(parts(await remote())).toEqual(parts(await here()));
    expect((await push(there.as())).message).toContain('"unchanged":true');
  });

  it("refuses other content without --replace, before anything is sent", async () => {
    await push(there.as());
    await editHere("Edited here");
    const was = await remote();
    there.seen.length = 0;
    await expect(push(there.as())).rejects.toThrow(
      /^the deployment has diverged from your local copy: .*\nRun `cloudhal pull` first/,
    );
    expect(there.seen.some((s) => s.includes("imports"))).toBe(false);
    expect(await remote()).toEqual(was);
    await push(there.as(), { replace: true });
    expect(parts(await remote())).toEqual(parts(await here()));
  });

  it("never overwrites an edit made there meanwhile, with --replace too", async () => {
    await push(there.as());
    const page = await editHere("Edited here");
    const racing = there.as(async (what) => {
      if (what === "POST imports/commit") {
        const now = (await there.store.getPage(page.id)) as Page;
        await there.store.updatePage({ ...now, title: "Edited there" });
      }
      return undefined;
    });
    await expect(push(racing, { replace: true })).rejects.toThrow(
      `the site was edited on the deployment while the push was being applied: 1 node(s) changed (${page.id}). None of its content was overwritten.`,
    );
    expect((await there.store.getPage(page.id))?.title).toBe("Edited there");
  });

  it("starts again by itself after a pause of more than an hour", async () => {
    let expired = 0;
    const f = there.as((what) => {
      if (what !== "PUT imports/nodes" || expired++ > 0) return undefined;
      return Response.json({ error: "import_expired", message: "idle" }, { status: 409 });
    });
    expect((await push(f)).pushed).toBe(true);
    expect(there.seen.filter((s) => s === "POST imports")).toHaveLength(2);
    expect(lines.join("\n")).toContain("paused for too long");
    expect(parts(await remote())).toEqual(parts(await here()));
  });

  it("says what another push, a sweep or a deployment's limit means", async () => {
    const answers: readonly [string, object, string | RegExp][] = [
      ["PUT imports/nodes", { error: "import_replaced", message: "another import" }, /^another/],
      [
        "POST imports",
        { error: "conflict", message: "a sweep runs", details: { code: "gc_in_progress" } },
        /^the deployment is removing old versions right now: a sweep runs\nPush again/,
      ],
    ];
    for (const [route, answer, said] of answers)
      await expect(
        push(
          there.as((what) => (what === route ? Response.json(answer, { status: 409 }) : undefined)),
        ),
      ).rejects.toThrow(said);
    for (const [answer, said] of [
      [
        new Response("<h1>Bad gateway</h1>", { status: 502 }),
        "push failed (502): Bad gateway\nThe site there is unchanged",
      ],
      [new Response("<h1>Hello</h1>"), "the deployment's answer is not one to a push"],
      [Response.json({ bodies: [] }), "the deployment's answer is not one to a push"],
      // `whileTokenPropagates` looks for this.
      [new Response("{}", { status: 401 }), "(401)"],
    ] as const)
      await expect(
        push(there.as((what) => (what === "POST imports/missing" ? answer.clone() : undefined))),
      ).rejects.toThrow(said);

    const imports = { version: 1, refs: 7, nodes: 2 };
    const small = there.as((what) =>
      what === "GET features"
        ? Response.json({ features: { bundles: [V1, V2], sync: { ...SYNC, imports } } })
        : undefined,
    );
    there.seen.length = 0;
    await expect(push(small)).rejects.toThrow(/one import takes at most 2/);
    expect(there.seen.some((s) => s.includes("imports"))).toBe(false);
    expect(await there.store.getSite(siteId)).toBeUndefined();
  });

  it("open releases: refused at once, cancelled with --cancel-schedules just before the commit", async () => {
    await push(there.as());
    const page = await editHere("Edited here");
    const releases = new ReleaseService({ graph: there.store });
    const { release } = await releases.create({ siteId, set: [page.id], createdBy: person });
    there.seen.length = 0;
    await expect(push(there.as(), { replace: true })).rejects.toThrow(
      new RegExp(`open releases[\\s\\S]*${release.id} draft[\\s\\S]*--cancel-schedules`),
    );
    expect(there.seen).not.toContain("PUT imports/nodes");
    // A push that stops before the commit cancels nothing.
    const stopping = there.as((what) => {
      if (what === "POST imports/commit") throw new TypeError("fetch failed");
      return undefined;
    });
    const options = { replace: true, cancelSchedules: true };
    await expect(push(stopping, options)).rejects.toThrow("push stopped");
    expect(await releases.openReleases(siteId)).toHaveLength(1);
    await push(there.as(), options);
    expect(await releases.openReleases(siteId)).toEqual([]);
    expect((await there.store.getPage(page.id))?.title).toBe("Edited here");
  });

  it("a first deploy leaves a site alone that arrived in between", async () => {
    const racing = there.as(async (what) => {
      if (what === "GET features") {
        const other = await here();
        await editHere("Edited here");
        const res = await there.as()(`${ADMIN}/api/admin/sites/${siteId}/bundle`, {
          method: "PUT",
          headers: { authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify(await withMedia(other)),
        });
        expect(res.status).toBe(200);
      }
      return undefined;
    });
    expect(await push(racing, { ifAbsent: true })).toEqual({
      pushed: false,
      message: "already deployed",
    });
    expect((await there.store.listPages(siteId))[0]?.title).toBe("Edit 2");
  });
});

/** The bytes a bundle needs there before it is taken. */
async function withMedia<T extends SiteBundleV2>(bundle: T): Promise<T> {
  for (const m of bundle.media ?? [])
    await there.blobs.put(mediaBlobKey(siteId, m.sha256), new Uint8Array(PNG_1X1), {
      sha256: m.sha256,
      contentType: m.mediaType,
    });
  return bundle;
}

describe("an older CLI or admin Worker (RFC-0063, Compatibility)", () => {
  it("pushes the bundle to a deployment that does not list imports, whatever else it lists", async () => {
    for (const [features, format] of OLDER) {
      there = await deployment();
      const older = before(features);
      let sent: { format?: string } = {};
      const f = there.as((what, body) => {
        if (what === "PUT bundle") sent = JSON.parse(body ?? "{}") as typeof sent;
        return older(what, body);
      });
      expect((await push(f)).pushed).toBe(true);
      expect(sent.format).toBe(format);
      expect(there.seen.some((s) => s.includes("imports"))).toBe(false);
      expect(parts(await remote())).toEqual(parts(await here()));
    }
    const other = { ...SYNC, imports: { version: 2, refs: 7, nodes: 9 } };
    const later = before({ bundles: [V1, V2], sync: other });
    expect((await push(there.as(later))).message).toContain('"unchanged":true');
    expect(there.seen.some((s) => s.includes("imports"))).toBe(false);
  });

  it("says to update a deployment that did not manage the bundle", async () => {
    const older = before({ bundles: [V1, V2], sync: SYNC });
    for (const status of [503, 413]) {
      const f = there.as((what, body) =>
        what === "PUT bundle" ? new Response("error code: 1102", { status }) : older(what, body),
      );
      await expect(push(f)).rejects.toThrow(/^push failed.*\n.*`cloudhal deploy`/);
    }
    const f = there.as((what, body) =>
      what === "PUT bundle" ? new Response("no", { status: 400 }) : older(what, body),
    );
    await expect(push(f)).rejects.toThrow(/^push failed \(400\): no$/);
  });

  it("takes an older CLI's bundle as before, which ends a push in pages", async () => {
    // What every CLI up to 0.19.0 does.
    const oldPush = async (format: SiteBundleFormat, mode: string) => {
      const bundle = await withLocal((l) => exportSite(l, siteId, { format }));
      await withMedia(bundle as SiteBundleV2);
      return there.as()(`${ADMIN}/api/admin/sites/${siteId}/bundle?mode=${mode}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify(bundle),
      });
    };
    expect((await oldPush(V1, "bootstrap")).status).toBe(200);
    await editHere("Edited here");
    expect((await oldPush(V2, "bootstrap")).status).toBe(409);
    expect((await oldPush(V2, "replace")).status).toBe(200);
    expect(parts(await remote())).toEqual(parts(await here()));

    await editHere("Edited again");
    const overtaken = there.as(async (what) => {
      if (what === "POST imports/commit") {
        await editHere("The old CLI's");
        expect((await oldPush(V2, "replace")).status).toBe(200);
      }
      return undefined;
    });
    await expect(push(overtaken, { replace: true })).rejects.toThrow(/another import of site/);
    expect((await there.store.listPages(siteId))[0]?.title).toBe("The old CLI's");
  });
});
