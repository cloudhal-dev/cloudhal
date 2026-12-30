/** Shared by the suites of a site written in pages (RFC-0063 §3, #986). */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import type { ExportPage, PageLimits, PageQuery } from "../src/export-pages/index.ts";
import { sitePages } from "../src/export-pages/index.ts";
import {
  type ImportRequests,
  type PushPagesOptions,
  type PushSource,
  type PushTarget,
  pushPages,
  type SiteImportsOptions,
  siteImports,
} from "../src/import-pages/index.ts";
import { readNodeBody } from "../src/node-bodies.ts";
import { FIELDS_SUPPORTED } from "../src/references/definitions.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite, type StoragePair } from "../src/sync.ts";
import { putMedia } from "./export-pages-kit.ts";

export interface LocalStore extends StoragePair {
  readonly store: SiteGraphStore;
}

/** A local project's store, one that takes every field type. */
export async function localStore(): Promise<LocalStore> {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs, fieldTypes: FIELDS_SUPPORTED });
  await store.init();
  return { sql, blobs, store };
}

/** Small enough that a starter site takes many requests of every kind. */
export const SMALL_PUSH: PageLimits = { bytes: 6_000, rows: 5, refs: 7 };

/** The site as `cloudhal push` reads it from the local store. */
export async function pushSource(from: StoragePair, siteId: string): Promise<PushSource> {
  const bundle = await exportSite(from, siteId, {
    format: "cloudhal.site-bundle@2",
    skipBlobs: async () => true,
  });
  return {
    bundle,
    body: async (hash) => {
      const data = await readNodeBody(from.blobs, siteId, hash);
      return data ? new TextDecoder().decode(data) : undefined;
    },
  };
}

export type ImportCall = keyof ImportRequests;

/** `imports` with `before` run ahead of every request and `after` behind it. */
export function hookedImports(
  imports: ImportRequests,
  on: {
    before?: (call: ImportCall, args: readonly unknown[]) => unknown;
    after?: (call: ImportCall, args: readonly unknown[]) => unknown;
  },
): ImportRequests {
  const wrap =
    <A extends unknown[], R>(name: ImportCall, call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await on.before?.(name, args);
      const answer = await call(...args);
      await on.after?.(name, args);
      return answer;
    };
  return {
    start: wrap("start", imports.start),
    missing: wrap("missing", imports.missing),
    objects: wrap("objects", imports.objects),
    nodes: wrap("nodes", imports.nodes),
    snapshots: wrap("snapshots", imports.snapshots),
    commit: wrap("commit", imports.commit),
  };
}

export interface PushOptions extends PushPagesOptions {
  readonly server?: Partial<SiteImportsOptions>;
  readonly before?: (call: ImportCall, args: readonly unknown[]) => unknown;
  readonly after?: (call: ImportCall, args: readonly unknown[]) => unknown;
  /** The server's side, instead of one made here. */
  readonly imports?: ImportRequests;
  /** The target's store as its admin Worker has it, when a test races it. */
  readonly over?: StoragePair;
  /** Run ahead of every page read of the target. */
  readonly reading?: (query?: PageQuery) => unknown;
}

/** The admin Worker's side of a push. */
export async function pushTarget(
  to: LocalStore,
  siteId: string,
  o: PushOptions = {},
): Promise<PushTarget> {
  const limits = o.limits ?? SMALL_PUSH;
  const server = { fieldTypes: to.store.fieldTypes, limits, ...o.server };
  const imports = o.imports ?? siteImports(o.over ?? to, siteId, server);
  const pages = sitePages(to, siteId, { limits });
  const on =
    <T>(read: (q?: PageQuery) => Promise<ExportPage<T>>) =>
    async (q?: PageQuery) => {
      await o.reading?.(q);
      return read(q);
    };
  return {
    imports: hookedImports(imports, o),
    pages: (await to.store.getSite(siteId))
      ? { nodes: on(pages.nodes), refs: on(pages.refs) }
      : undefined,
    sendMedia: (media) => putMedia(to, siteId, media),
  };
}

/** `cloudhal push` in pages. */
export async function push(
  from: StoragePair,
  to: LocalStore,
  siteId: string,
  options: PushOptions = {},
) {
  const { mode, log, limits = SMALL_PUSH } = options;
  return pushPages(await pushSource(from, siteId), await pushTarget(to, siteId, options), {
    mode,
    log,
    limits,
  });
}

/** `cloudhal push` as one bundle: what the pages must match. */
export async function bundlePush(
  from: StoragePair,
  to: LocalStore,
  siteId: string,
  mode: "bootstrap" | "replace" = "bootstrap",
) {
  const bundle = await exportSite(from, siteId, { format: "cloudhal.site-bundle@2" });
  await putMedia(to, siteId, bundle.media ?? []);
  return importSite(to, bundle, { mode, published: "target", fieldTypes: to.store.fieldTypes });
}

/** A stored file, its bytes as empty as `putMedia`'s. */
export async function addAsset(store: SiteGraphStore, siteId: string, digit: string) {
  const sha256 = digit.repeat(64);
  const meta = { sha256, bytes: 10, mediaType: "image/png" };
  await store.leaseBlob(siteId, sha256, "2099-01-01T00:00:00.000Z", meta);
  await store.markBlobStored(siteId, meta);
  const { asset } = await store.createAsset({
    siteId,
    kind: "image",
    mediaType: "image/png",
    image: { width: 1, height: 1 },
    bytes: 10,
    sha256,
    slug: `photo-${digit}`,
    status: "active",
    uploadedBy: { kind: "system", id: "sys_pages0000001" },
    source: { kind: "upload" },
    storage: { kind: "blob" },
  });
  return asset;
}

/** A site with one of everything an import writes: fields, references, a file, a domain. */
export async function richSite(store: SiteGraphStore, slug = "pages") {
  const seeded = await seedStarterSite(store, { name: "Pages", slug });
  const site = await store.updateSite({
    ...((await store.getSite(seeded.id)) as Site),
    domains: [{ hostname: `${slug}.example.com`, primary: true }],
    collections: {
      ...seeded.collections,
      places: {},
      events: {
        fields: [
          {
            key: "venue",
            type: "reference",
            labels: { en: { label: "Venue" } },
            localized: false,
            collections: ["places"],
          },
          { key: "seats", type: "number", labels: { en: { label: "Seats" } }, localized: false },
        ],
      },
    },
  } as Site);
  const photo = await addAsset(store, site.id, "a");
  const { terms } = (await store.listContentEntries(site.id))[0] as ContentEntry;
  const entry = (collection: string, name: string, more: object = {}) =>
    store.createContentEntry({
      siteId: site.id,
      collection,
      slug: name,
      title: name,
      locale: "en",
      status: "published",
      ...{ terms, fields: {}, tags: [], author: { kind: "system", id: "sys_pages0000001" } },
      body: { format: "markdown", value: `About ${name}.` },
      ...more,
    } as never);
  const hall = await entry("places", "hall");
  const talk = await entry("events", "talk", {
    fields: { venue: hall.id, seats: 40 },
    coverImage: { assetId: photo.id, src: `/media/${photo.sha256}`, alt: "A photo" },
  });
  const panel = await entry("events", "panel", { fields: { venue: hall.id } });
  for (let i = 0; i < 8; i++)
    await store.createRedirect({
      ...{ siteId: site.id, from: `/old-${i}`, to: "/about" },
      ...{ status: 301, match: "exact", reason: "manual" },
    });
  return { siteId: site.id, photo, hall, talk, panel };
}

/** A push that stops on purpose. */
export class Stopped extends Error {}

/** Lets `n` requests of a push through, then stops it after the last was answered. */
export function stopAfter(n: number): Pick<PushOptions, "after"> {
  let left = n;
  return {
    after: () => {
      if (--left === 0) throw new Stopped(`stopped after ${n}`);
    },
  };
}
