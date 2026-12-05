/**
 * Staging and completing uploads (RFC-0004 §5.2 and §4.5, RFC-0048 §2.5). Staging puts verified
 * bytes under their content key behind a lease and marks the ledger row `stored`; completing
 * inserts the asset node and releases the lease. `ingestAsset`/`ingestAssetStream` run both in one
 * call; an agent's upload link runs them in two (the PUT stages, `complete_upload` completes), with
 * the lease held until the link's `completeBy`. Worker-safe.
 */
import type { Actor, Asset } from "@cloudhal/core-contracts";
import { type BlobStore, readAllBytes, type SqlDriver, type SqlStatement } from "@cloudhal/storage";
import { InvariantError } from "../errors.ts";
import type { Creatable } from "../nodes.ts";
import { type InspectedUpload, refuseBadCaptions } from "./ingest.ts";
import { sniff } from "./sniff.ts";
import {
  type AssetKind,
  MEDIA_TYPES,
  type MediaTypeInfo,
  normalizeMediaType,
  slugifyFilename,
} from "./types.ts";
import { vttProblems } from "./vtt.ts";

/** Key of a site's content in the blob store (derived, never stored in a document; §4.1). */
export function mediaBlobKey(siteId: string, sha256: string): string {
  if (!/^[a-z]+_[A-Za-z0-9]{6,32}$/.test(siteId) || !/^[0-9a-f]{64}$/.test(sha256))
    throw new InvariantError("invalid_asset", "invalid site id or sha256 for a media key");
  return `media/${siteId}/${sha256}`;
}

/** Fields a person or agent chooses for an asset (everything else is measured by the server). */
export interface AssetFields {
  readonly title?: Asset["title"];
  readonly alt?: Asset["alt"];
  readonly caption?: Asset["caption"];
  readonly credit?: Asset["credit"];
  readonly license?: Asset["license"];
  readonly decorative?: boolean;
  readonly slug?: string;
  readonly metadata?: Asset["metadata"];
  /** Client-computed placeholders (Studio); only their format is checked (§5.3). */
  readonly image?: { readonly blurhash?: string; readonly lqip?: string; readonly color?: string };
}

/** What staging needs from the asset engine. */
export interface StageKernel {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  stamp(): string;
  newId(prefix: string): string;
  /** Stored bytes per site; 0 = unlimited. */
  readonly quotaBytes: number;
  leaseBlob(
    siteId: string,
    sha256: string,
    until: string,
    meta: { bytes: number; mediaType: string; originalSha256?: string | undefined },
  ): Promise<"uploading" | "stored">;
  markBlobStored(
    siteId: string,
    meta: { sha256: string; bytes: number; mediaType: string; originalSha256?: string | undefined },
  ): Promise<void>;
}

/** Content that is stored and leased, waiting for its asset node. */
export interface StagedContent {
  readonly sha256: string;
  /** SHA-256 of the bytes as uploaded, when metadata stripping changed them. */
  readonly originalSha256?: string;
  readonly bytes: number;
  readonly mediaType: string;
  readonly kind: Exclude<AssetKind, "other">;
  readonly image?: InspectedUpload["image"];
  readonly warnings: readonly string[];
}

/** The fields of an asset node that a staged upload does not measure. */
export interface DraftOptions {
  readonly siteId: string;
  readonly filename?: string | undefined;
  readonly uploadedBy: Actor;
  readonly source:
    | { kind: "upload" }
    | { kind: "fetch"; url: string; fetchedAt: string }
    | { kind: "import"; from: string; importer?: string };
  readonly fields: AssetFields;
}

const PURGED =
  "this content was taken down on this site and cannot be uploaded again unless a person lifts the takedown";

/** Refuses content (stored or as-uploaded SHA-256) that was taken down on the site. */
export async function refusePurged(
  sql: SqlDriver,
  siteId: string,
  hashes: readonly string[],
): Promise<void> {
  const list = JSON.stringify(hashes);
  const row = await sql.get<{ sha256: string }>(
    "SELECT sha256 FROM media_blobs WHERE site_id = ? AND state = 'purged' AND (sha256 IN (SELECT value FROM json_each(?)) OR original_sha256 IN (SELECT value FROM json_each(?))) LIMIT 1",
    [siteId, list, list],
  );
  if (row) throw new InvariantError("purged", PURGED);
}

/** The site quota (§4.4): stored and leased bytes, other content than `sha256`, plus `bytes`. */
export async function checkQuota(
  k: Pick<StageKernel, "sql" | "quotaBytes">,
  siteId: string,
  sha256: string,
  bytes: number,
): Promise<void> {
  const quota = k.quotaBytes;
  if (quota <= 0) return;
  const r = await k.sql.get<{ n: number }>(
    "SELECT coalesce(sum(bytes), 0) AS n FROM media_blobs WHERE site_id = ? AND state IN ('uploading', 'stored') AND sha256 != ?",
    [siteId, sha256],
  );
  const used = r?.n ?? 0;
  if (used + bytes > quota)
    throw new InvariantError(
      "quota_exceeded",
      `this site's media storage is full (${Math.round(used / 1048576)} of ${Math.round(quota / 1048576)} MB); delete unused files or ask the operator for more space`,
      { used, quota },
    );
}

/** Once the node exists it holds the content; the lease is no longer needed. */
export function releaseLeaseStatement(siteId: string, sha256: string): SqlStatement {
  return {
    sql: "UPDATE media_blobs SET lease_until = NULL WHERE site_id = ? AND sha256 = ? AND state = 'stored' AND EXISTS (SELECT 1 FROM nodes WHERE site_id = ? AND kind = 'asset' AND key = ?)",
    params: [siteId, sha256, siteId, sha256],
  };
}

/** Buffered bytes that passed §5.2 inspection: lease → put (unless present) → `stored`. */
export async function stageBuffered(
  k: StageKernel,
  siteId: string,
  inspected: InspectedUpload,
  leaseUntil: string,
): Promise<StagedContent> {
  const meta = {
    sha256: inspected.sha256,
    bytes: inspected.bytes.byteLength,
    mediaType: inspected.mediaType,
    originalSha256: inspected.originalSha256,
  };
  await k.leaseBlob(siteId, inspected.sha256, leaseUntil, meta);
  const key = mediaBlobKey(siteId, inspected.sha256);
  const head = await k.blobs.head(key);
  if (!head || head.size !== inspected.bytes.byteLength)
    await k.blobs.put(key, inspected.bytes, {
      sha256: inspected.sha256,
      contentType: inspected.mediaType,
    });
  await k.markBlobStored(siteId, meta);
  return {
    sha256: inspected.sha256,
    ...(inspected.originalSha256 ? { originalSha256: inspected.originalSha256 } : {}),
    bytes: inspected.bytes.byteLength,
    mediaType: inspected.mediaType,
    kind: inspected.kind,
    ...(inspected.image ? { image: inspected.image } : {}),
    warnings: inspected.warnings,
  };
}

/**
 * The checks a streamed upload passes before any byte is read: a size and SHA-256, an accepted
 * non-image type (images are buffered to strip their metadata) within the path's cap.
 */
export function streamType(input: {
  readonly size: number;
  readonly sha256: string;
  readonly declaredType?: string | undefined;
  readonly maxBytes?: number | undefined;
  readonly caps?: Readonly<Record<string, number>> | undefined;
}): { declared: string; info: MediaTypeInfo } {
  if (!/^[0-9a-f]{64}$/.test(input.sha256) || !Number.isInteger(input.size) || input.size <= 0)
    throw new InvariantError("invalid_asset", "a streamed upload needs its size and sha256");
  const declared = normalizeMediaType(input.declaredType);
  const info = declared ? MEDIA_TYPES[declared] : undefined;
  if (!declared || !info)
    throw new InvariantError("unsupported_type", `${declared ?? "this type"} is not accepted`);
  if (info.kind === "image")
    throw new InvariantError(
      "unsupported_type",
      "images are uploaded through the buffered path, which strips their metadata",
    );
  const cap = Math.min(info.cap, input.caps?.[declared] ?? info.cap, input.maxBytes ?? info.cap);
  if (input.size > cap)
    throw new InvariantError("too_large", `${info.label} files may be at most ${cap} bytes`, {
      bytes: input.size,
      limit: cap,
    });
  return { declared, info };
}

/**
 * Streams exactly `size` bytes whose SHA-256 the blob store verifies before the object is visible,
 * then sniffs the stored head and tail: the sniffed type must be the declared one (a mismatch
 * deletes an object this upload created). Lease → put → sniff → `stored`.
 */
export async function stageStream(
  k: StageKernel,
  input: {
    readonly siteId: string;
    readonly stream: ReadableStream<Uint8Array>;
    readonly size: number;
    readonly sha256: string;
    readonly declared: string;
    readonly info: MediaTypeInfo;
    readonly leaseUntil: string;
  },
): Promise<StagedContent> {
  const { siteId, stream, size, sha256, declared, info } = input;
  const meta = { sha256, bytes: size, mediaType: declared };
  const before = await k.leaseBlob(siteId, sha256, input.leaseUntil, meta).catch(async (e) => {
    await stream.cancel().catch(() => {});
    throw e;
  });
  const key = mediaBlobKey(siteId, sha256);
  const blobs = k.blobs;
  if (blobs.putStream) await blobs.putStream(key, stream, { size, sha256, contentType: declared });
  else {
    // Adapters without streaming: buffered, bounded (RFC-0004 §4.1).
    if (size > 25 * 1024 * 1024) {
      await stream.cancel().catch(() => {});
      throw new InvariantError("too_large", "this storage backend accepts at most 25 MB here");
    }
    const bytes = await readAllBytes(stream, size);
    await blobs.put(key, bytes, { sha256, contentType: declared });
  }
  const head = await readRange(blobs, key, 0, Math.min(4096, size));
  const tail = await readRange(blobs, key, Math.max(0, size - 4), Math.min(4, size));
  const s = sniff(head, tail);
  const sniffed =
    s.kind === "type" ? s.mediaType : s.kind === "text" && info.text ? declared : undefined;
  if (sniffed !== declared || (s.kind === "text" && declared.includes("json") && !s.json)) {
    if (before === "uploading") await blobs.delete(key);
    throw new InvariantError(
      s.kind === "type" || s.kind === "text" ? "type_mismatch" : "unsupported_type",
      s.kind === "type"
        ? `this file is ${MEDIA_TYPES[s.mediaType]?.label ?? s.mediaType}, not ${info.label}`
        : `this file is not ${info.label}`,
    );
  }
  if (declared === "text/vtt") {
    // RFC-0055 §9: captions are small (1 MB); the whole stored file is checked, not just its head.
    const problems = vttProblems(await readRange(blobs, key, 0, size));
    if (problems.length && before === "uploading") await blobs.delete(key);
    refuseBadCaptions(problems);
  }
  await k.markBlobStored(siteId, meta);
  return {
    sha256,
    bytes: size,
    mediaType: declared,
    kind: info.kind as StagedContent["kind"],
    warnings: [],
  };
}

/** The asset node for staged content: measured values from staging, chosen ones from the caller. */
export function assetDraft(staged: StagedContent, o: DraftOptions): Creatable<Asset> {
  const f = o.fields;
  const source =
    o.source.kind === "upload"
      ? { kind: "upload" as const, ...(o.filename ? { filename: o.filename.slice(0, 255) } : {}) }
      : o.source;
  return {
    siteId: o.siteId,
    kind: staged.kind,
    mediaType: staged.mediaType,
    bytes: staged.bytes,
    sha256: staged.sha256,
    ...(staged.originalSha256 ? { originalSha256: staged.originalSha256 } : {}),
    slug: f.slug ?? slugifyFilename(o.filename, staged.kind),
    storage: { kind: "blob" },
    ...(staged.image
      ? {
          image: {
            ...staged.image,
            ...(f.image?.blurhash ? { blurhash: f.image.blurhash } : {}),
            ...(f.image?.lqip ? { lqip: f.image.lqip } : {}),
            ...(f.image?.color ? { color: f.image.color } : {}),
          },
        }
      : {}),
    ...(f.title ? { title: f.title } : {}),
    ...(f.alt ? { alt: f.alt } : {}),
    ...(f.caption ? { caption: f.caption } : {}),
    ...(f.credit ? { credit: f.credit } : {}),
    ...(f.license ? { license: f.license } : {}),
    ...(f.decorative ? { decorative: true } : {}),
    ...(f.metadata ? { metadata: f.metadata } : {}),
    status: "active",
    uploadedBy: o.uploadedBy,
    source,
  };
}

async function readRange(
  blobs: BlobStore,
  key: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  if (length <= 0) return new Uint8Array(0);
  if (blobs.getStream) {
    const s = await blobs.getStream(key, { range: { offset, length } });
    return s ? readAllBytes(s.body, length) : new Uint8Array(0);
  }
  const all = await blobs.get(key);
  return all ? all.slice(offset, offset + length) : new Uint8Array(0);
}
