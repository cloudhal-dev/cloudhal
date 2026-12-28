/** What the asset engine (`assets.ts`) is given, and what of an asset never changes. */
import type { Actor } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";

/** What an update of an asset may not change. */
export const IMMUTABLE_FIELDS = [
  "siteId",
  "sha256",
  "originalSha256",
  "bytes",
  "mediaType",
  "kind",
  "storage",
  "source",
  "uploadedBy",
  "status",
  "createdAt",
] as const;

/** What the store lends its asset engine. */
export interface AssetKernel {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  stamp(): string;
  newId(prefix: string): string;
  /** Stored bytes per site; 0 = unlimited. */
  readonly quotaBytes: number;
  readonly onMediaPurged?: ((siteId: string, assetIds: string[]) => Promise<void>) | undefined;
  readonly onHookError: (error: unknown) => void;
  /** Who the store writes as: the author of its marks. */
  readonly actor: Actor | undefined;
}
