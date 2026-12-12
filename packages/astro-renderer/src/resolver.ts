/**
 * Per-request source selection for a deployed site (Cloudflare Worker or a Node server):
 *
 * - **Published** (default): the site's `publishedSnapshotId` pointer decides what renders, so
 *   publish and rollback are pointer flips — no rebuild, no redeploy. Snapshots are immutable,
 *   so their sources are cached per isolate; the pointer itself is re-read after `pointerTtlMs`.
 * - **Time gates** (RFC-0008 §7): the published source is the snapshot as seen at the request's
 *   instant (`SnapshotSource.at`), so embargoed and expired pages and entries are absent.
 * - **Preview**: a signed token (`?cloudhal-preview=<token>`, then a cookie) shows drafts (`live`)
 *   or any snapshot, gated nodes included. Tokens are minted by the admin API (`mintPreviewToken`). `?cloudhal-preview=exit`
 *   leaves preview mode.
 */
import type { Site } from "@cloudhal/core-contracts";
import { type EdgeBodyCache, type SiteGraphStore, verifyPreviewToken } from "@cloudhal/core-ts";
import type { LoadBudget } from "./load-budget.ts";
import { siteOnly } from "./site-only.ts";
import { type GraphSource, LiveSource, SnapshotSource } from "./source.ts";

export const PREVIEW_PARAM = "cloudhal-preview";
export const PREVIEW_COOKIE = "cloudhal_preview";

export type Resolution =
  | {
      kind: "published";
      source: SnapshotSource;
      snapshotId: string;
      /** The request's instant (ms): what the source's gates were checked against. */
      at: number;
      previewError?: string;
      /** Clears a stale or exited preview cookie. */
      setCookie?: string;
    }
  | {
      kind: "preview";
      source: GraphSource;
      target: "live" | { snapshot: string };
      /** Set when the token arrived in the URL: persist it for the rest of the session. */
      setCookie?: string;
    }
  | { kind: "unpublished"; previewError?: string; setCookie?: string };

export interface SiteResolverOptions {
  store: SiteGraphStore;
  siteId: string;
  /** HMAC secret shared with the admin API; without it preview links are ignored. */
  previewSecret?: string | undefined;
  /** How long the published pointer is trusted before re-reading it. Default 2000 ms. */
  pointerTtlMs?: number | undefined;
  /**
   * Persist a preview token from the URL in an HttpOnly cookie (default true). Disable it behind
   * an edge cache that does not vary on cookies; carry the token in links instead.
   */
  previewCookie?: boolean | undefined;
  /** Snapshot sources kept per isolate (they are immutable). Default 8. */
  snapshotCacheSize?: number | undefined;
  /**
   * RFC-0010 read-through: keeps a background bundle write alive (the Worker's `waitUntil`). With
   * it, the published snapshot gets a bundle the first time it renders without one.
   */
  persistBundle?: ((task: Promise<unknown>) => void) | undefined;
  /** Bounds each snapshot's first body read (#642); the Site Worker passes `SITE_WORKER_LOAD_BUDGET`. */
  loadBudget?: LoadBudget | undefined;
  /** RFC-0059 2b: load lazily past this many bytes of bodies (0 with `CLOUDHAL_LAZY_BODIES=always`). */
  lazyBodyBytes?: number | undefined;
  /** RFC-0059 2b: the edge cache of entry bodies (the Cache API on the Site Worker). */
  edgeBodies?: EdgeBodyCache | undefined;
  now?: () => number;
}

function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export class SiteResolver {
  readonly #o: {
    store: SiteGraphStore;
    siteId: string;
    pointerTtlMs: number;
    snapshotCacheSize: number;
    previewCookie: boolean;
    now: () => number;
    previewSecret?: string;
    persistBundle?: (task: Promise<unknown>) => void;
    loadBudget?: LoadBudget;
    lazyBodyBytes?: number;
    edgeBodies?: EdgeBodyCache;
  };
  #pointer: { site: Site; at: number } | undefined;
  /** The published snapshot last served: its source is dropped when the pointer moves on. */
  #published: string | undefined;
  readonly #snapshots = new Map<string, Promise<SnapshotSource>>();

  constructor(options: SiteResolverOptions) {
    this.#o = {
      store: options.store,
      siteId: options.siteId,
      pointerTtlMs: options.pointerTtlMs ?? 2000,
      snapshotCacheSize: options.snapshotCacheSize ?? 8,
      previewCookie: options.previewCookie ?? true,
      now: options.now ?? Date.now,
      ...(options.previewSecret ? { previewSecret: options.previewSecret } : {}),
      ...(options.persistBundle ? { persistBundle: options.persistBundle } : {}),
      ...(options.loadBudget ? { loadBudget: options.loadBudget } : {}),
      ...(options.lazyBodyBytes !== undefined ? { lazyBodyBytes: options.lazyBodyBytes } : {}),
      ...(options.edgeBodies ? { edgeBodies: options.edgeBodies } : {}),
    };
  }

  /** The store sources read from (the media route needs its blobs and ledger). */
  get store(): SiteGraphStore {
    return this.#o.store;
  }

  /** Forget the cached pointer (e.g. after a publish handled in the same isolate). */
  invalidate(): void {
    this.#pointer = undefined;
  }

  async site(): Promise<Site> {
    const now = this.#o.now();
    if (!this.#pointer || now - this.#pointer.at > this.#o.pointerTtlMs) {
      const site = await this.#o.store.getSite(this.#o.siteId);
      if (!site) throw new Error(`site ${this.#o.siteId} not found`);
      this.#pointer = { site, at: now };
    }
    return this.#pointer.site;
  }

  /**
   * RFC-0043 §1.6: the site node a public page may name for `resolution`, never a new store
   * read: the published snapshot's (already loaded, or loaded for the render anyway) for a
   * published site, so an unpublished rename or locale never shows; the live row `resolve` just
   * read before the first publish; nothing for a preview. `undefined` when it cannot be read.
   */
  async publicSite(resolution: Resolution): Promise<Site | undefined> {
    if (resolution.kind === "preview") return undefined;
    if (resolution.kind === "unpublished") return this.#pointer?.site;
    // RFC-0059 2b: the site node alone when nothing loaded the snapshot yet.
    return siteOnly(resolution.source).catch(() => undefined);
  }

  snapshot(id: string): Promise<SnapshotSource> {
    let entry = this.#snapshots.get(id);
    if (entry) {
      // refresh LRU position
      this.#snapshots.delete(id);
      this.#snapshots.set(id, entry);
      return entry;
    }
    entry = SnapshotSource.open(this.#o.store, id, {
      budget: this.#o.loadBudget,
      lazyBodyBytes: this.#o.lazyBodyBytes,
      edge: this.#o.edgeBodies,
    });
    entry.catch(() => this.#snapshots.delete(id));
    this.#snapshots.set(id, entry);
    while (this.#snapshots.size > this.#o.snapshotCacheSize) {
      const oldest = this.#snapshots.keys().next().value as string;
      this.#snapshots.delete(oldest);
    }
    return entry;
  }

  async resolve(request: Request): Promise<Resolution> {
    const url = new URL(request.url);
    const fromUrl = url.searchParams.get(PREVIEW_PARAM);
    const secure = url.protocol === "https:";
    const cookie = (value: string, maxAge: number) =>
      `${PREVIEW_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;

    let previewError: string | undefined;
    let clearCookie: string | undefined;
    if (fromUrl === "exit") {
      clearCookie = cookie("", 0);
    } else {
      const token =
        fromUrl ??
        (this.#o.previewCookie
          ? readCookie(request.headers.get("cookie"), PREVIEW_COOKIE)
          : undefined);
      if (token && this.#o.previewSecret) {
        try {
          const claims = await verifyPreviewToken(
            this.#o.previewSecret,
            token,
            this.#o.siteId,
            this.#o.now(),
          );
          // Previews show drafts and gated nodes alike (RFC-0008 §7.3); they are never cached.
          const source =
            claims.target === "live"
              ? new LiveSource(this.#o.store, this.#o.siteId, { includeDrafts: true })
              : (await this.snapshot(claims.target.snapshot)).ungated();
          if (source instanceof SnapshotSource && source.snapshot.siteId !== this.#o.siteId)
            throw new Error("snapshot belongs to another site");
          const maxAge = Math.max(0, claims.exp - Math.floor(this.#o.now() / 1000));
          return {
            kind: "preview",
            source,
            target: claims.target,
            ...(fromUrl && this.#o.previewCookie ? { setCookie: cookie(token, maxAge) } : {}),
          };
        } catch (e) {
          previewError = e instanceof Error ? e.message : String(e);
          if (!fromUrl) clearCookie = cookie("", 0);
        }
      } else if (token) {
        previewError = "preview is not enabled on this deployment";
      }
    }

    const site = await this.site();
    if (!site.publishedSnapshotId)
      return {
        kind: "unpublished",
        ...(previewError ? { previewError } : {}),
        ...(clearCookie ? { setCookie: clearCookie } : {}),
      };
    // RFC-0059 2b: a superseded published snapshot's loaded nodes are dropped, not kept beside
    // the new one's (a preview of it opens it again).
    if (this.#published && this.#published !== site.publishedSnapshotId)
      this.#snapshots.delete(this.#published);
    this.#published = site.publishedSnapshotId;
    // One instant for the whole request (RFC-0008 §7.1): a page and the lists on it agree.
    const at = this.#o.now();
    const live = await this.snapshot(site.publishedSnapshotId);
    if (this.#o.persistBundle) live.persistBundle(this.#o.persistBundle);
    const source = live.at(at);
    const published: Resolution = {
      kind: "published",
      source,
      snapshotId: site.publishedSnapshotId,
      at,
      ...(previewError ? { previewError } : {}),
    };
    // Leaving preview: the cookie must be cleared on a published response too.
    return clearCookie ? { ...published, setCookie: clearCookie } : published;
  }
}
