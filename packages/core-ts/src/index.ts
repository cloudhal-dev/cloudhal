/**
 * @cloudhal/core-ts — the Site Graph core in TypeScript (until the Rust port, ADR-0001).
 */

export {
  type AssetFields,
  type AssetPage,
  type AssetQuery,
  type AssetRefRow,
  type AssetUsage,
  type BlobLedgerRow,
  canonicalAsset,
  checkAssetRules,
  type GcResult,
  type IngestAssetInput,
  type IngestAssetResult,
  mediaBlobKey,
  type StreamIngestInput,
  type UploadTicket,
  type UploadTicketRequest,
} from "./assets.ts";
export * from "./availability.ts";
export {
  BLOCK_RENAME_BUDGET,
  BLOCK_RENAME_MIGRATION,
  type BlockRenameCounts,
  type BlockRenameOptions,
  type BlockRenameResult,
  renameBlockType,
} from "./block-rename/index.ts";
export * from "./body-blocks.ts";
export * from "./body-index.ts";
export * from "./body-ops.ts";
export {
  BROKEN_BLOCKS_MAX_IDS,
  BROKEN_BLOCKS_PAGE_LIMIT,
  type BrokenBlock,
  type BrokenBlocksPage,
  type BrokenBlocksQuery,
  type BrokenBlocksState,
  type BrokenNodeKind,
  checkPublishedBlocks,
  droppingEntries,
  entriesWithDrops,
  listBrokenBlocks,
  PUBLISHED_CHECK_CAP,
  type PublishedBlocksCounts,
  REPAIR_BLOCKS_MAX_WRITES,
  REPAIR_BLOCKS_MIGRATION,
  type RepairBlocksOptions,
  type RepairBlocksResult,
  type RepairedNode,
  repairBrokenBlocks,
} from "./broken-blocks/index.ts";
// RFC-0059 §4.2: the `snapshots.blobs` backfill of `bucket_blobs`.
export {
  type BucketBlobsBudget,
  type BucketBlobsResult,
  backfillBucketBlobs,
} from "./bucket-blobs-backfill.ts";
export * from "./bundles.ts";
export * from "./cache-purge.ts";
export * from "./cache-tags.ts";
export * from "./collections.ts";
export * from "./corrections.ts";
export * from "./cross-site.ts";
export * from "./design.ts";
export {
  type AttributedDiff,
  type DiffAuthor,
  diffWithAuthors,
} from "./diff-authors.ts";
export * from "./domains.ts";
// RFC-0059, amendment A6: the daily check of the newest snapshot.
export * from "./drift/index.ts";
export * from "./editions.ts";
export {
  applyFieldQuery,
  ENTRY_PAGE_LIMIT,
  type FieldEntryList,
  type FieldEntryListQuery,
  queryContentEntries,
} from "./entry-query.ts";
export * from "./entry-record.ts";
export * from "./errors.ts";
export { advancesDerivedGate, expiringEntries, type GateSide } from "./expiring-entries.ts";
// RFC-0063 §2 (#979): a site read in pages (`/api/admin/sites/:id/export`, `cloudhal pull`).
export * from "./export-pages/index.ts";
export * from "./fields-operations/index.ts";
export * from "./filter.ts";
export {
  type FormChange,
  formChangeNodes,
  formRefOf,
  formSourceOf,
  pendingFormChanges,
  snapshotFormChanges,
} from "./form-changes.ts";
export * from "./form-notices.ts";
// RFC-0059 3a-C: the retention sweep.
export * from "./gc/index.ts";
export * from "./hash.ts";
export { heapBytes, sampledHeapBytes } from "./heap-size.ts";
export type { NodeHold } from "./holds.ts";
export * from "./hosts.ts";
export * from "./ids.ts";
// RFC-0063 §3 (#986): a site written in pages (`/api/admin/sites/:id/imports`, `cloudhal push`).
export * from "./import-pages/index.ts";
export * from "./index-scopes.ts";
export {
  type LinkTarget,
  type LinkVersion,
  linkGroupOf,
  linkPath,
  writesLinks,
} from "./index-scopes-links.ts";
export { scopedBytes } from "./index-scopes-live.ts";
export { type ScopedWriteOptions, writeScopedIndex } from "./index-scopes-publish.ts";
export {
  type LocalePack,
  type LocaleRead,
  ScopedIndex,
  type ScopedReadOptions,
} from "./index-scopes-read.ts";
export {
  type ListValuesBudget,
  type RebuildListValuesOptions,
  type RebuildListValuesResult,
  type RebuiltCollection,
  rebuildListValues,
} from "./list-values/backfill.ts";
// RFC-0058 §5: writes outside a live room tell the room (`SiteGraphStoreOptions.live`).
export * from "./live-observer.ts";
// RFC-0058 §11: the site's `live` setting (operational, never rolled back with a snapshot).
export * from "./live-settings.ts";
export * from "./locale-paths.ts";
export {
  AGENT_UPLOAD_ATTEMPTS,
  type AgentUpload,
  type AgentUploadLimits,
  type AgentUploadRequest,
  type AgentUploadState,
  AgentUploads,
} from "./media/agent-uploads.ts";
export type { StagedContent } from "./media/stage.ts";
export {
  importMediaUrls,
  type LoadedSource,
  MEDIA_MIGRATION,
  type MediaImportOptions,
  type MediaImportResult,
  type MediaRevertResult,
  revertMediaImport,
} from "./media-import.ts";
export * from "./menu.ts";
export * from "./names.ts";
export * from "./node-bodies.ts";
export * from "./node-history.ts";
export { markWholeSites, WHOLE_SITE_HOLD_MS } from "./node-marks.ts";
export * from "./node-revert.ts";
export * from "./overload.ts";
export * from "./packs.ts";
export * from "./packs-bodies.ts";
export * from "./packs-index.ts";
export * from "./packs-index-snapshot.ts";
export * from "./packs-snapshot.ts";
export * from "./page-proposals/index.ts";
export * from "./permalinks.ts";
export * from "./preview-media.ts";
export * from "./preview-token.ts";
export * from "./proposal-blocks.ts";
export * from "./proposal-runs.ts";
export * from "./proposals.ts";
export {
  ancestorPaths,
  joinTarget,
  matchRedirect,
  normalisePath,
  type RedirectMatch,
  redirectKey,
  redirectLocale,
  splitTarget,
} from "./redirects.ts";
export {
  editorHopMembers,
  type HopMembers,
  type HopSite,
  hopMembersIn,
  hopValuesFor,
} from "./references/hop.ts";
export {
  getGroupMembers,
  type ReferrerCandidates,
  referrerCandidates,
} from "./references/reads.ts";
export {
  type RebuildEntryRefsOptions,
  type RebuildEntryRefsResult,
  type RebuiltEntryRefs,
  rebuildEntryRefs,
} from "./references/rebuild-job.ts";
export {
  listReferenceTargets,
  listReferrers,
  type ReferenceCard,
  type ReferenceTarget,
  type Referrer,
  referenceCard,
} from "./references/referrers.ts";
export {
  RELEASE_BLOB_ALLOWANCE,
  releaseBlobAllowance,
} from "./references/release-purge.ts";
export type {
  PublishReleaseInput,
  PublishReleaseResult,
  ReleasePurge,
} from "./release-apply.ts";
export * from "./request-metrics.ts";
export * from "./search.ts";
export * from "./search-ai.ts";
export * from "./search-provider.ts";
export * from "./seed.ts";
export * from "./site-delete.ts";
export * from "./site-search.ts";
export * from "./snapshot-backfill.ts";
export * from "./snapshot-format.ts";
export * from "./snapshot-migrate.ts";
export * from "./snapshot-refs.ts";
export * from "./snapshot-serve.ts";
export * from "./squash/index.ts";
// RFC-0051 §3: the writers' catalog rules (`checkCatalog`), their options and report.
export {
  type BodyOpChange,
  type BodyOpCheck,
  type BodyOpRefusal,
  bodyOpChecker,
} from "./store/body-op-check.ts";
export { unknownComponentsFrom } from "./store/catalog-check.ts";
// RFC-0045 §6: an entry's values through the field-operation markers, as the store reads them
// (MCP's approval prompts describe changes against it).
export { normalizeEntryFields } from "./store/entry-fields.ts";
export { FORMS_WRITE_SCOPE, withoutFormWrites } from "./store/form-writes.ts";
export { LIVE_BATCH_MAX, tellChangedNodes, withLiveNotices } from "./store/live-notify.ts";
export { dirtySetFrom, SNAPSHOT_READS } from "./store/snapshot-patch.ts";
export {
  SNAPSHOT_COUNTS,
  type SnapshotCounts,
  type SnapshotWaits,
} from "./store/snapshot-retry.ts";
export type {
  CatalogReport,
  CatalogWriteOptions,
  SiteWriteOptions,
  UnknownComponents,
} from "./store/types.ts";
export * from "./store.ts";
export * from "./sync.ts";
export {
  TAGS_MIGRATION,
  TAGS_MIGRATION_BATCH,
  type TagsMigrationResult,
  type TagsRevertResult,
} from "./tags-migration.ts";
export {
  type DefaultTaxonomyOptions,
  type EntryQuery,
  GOVERNANCE_ENTRY_LIMIT,
  type GovernanceResult,
  MAX_TERM_DEPTH,
  MAX_TERM_IDS_PER_ENTRY,
  type ReviewDecision,
  type TermQuery,
  type TermUsage,
} from "./taxonomy.ts";
export * from "./taxonomy-report.ts";
export { termSlug } from "./term-locales.ts";
export * from "./translation-checks.ts";
export * from "./translation-layout.ts";
