/**
 * Single list of root contracts. Order is the order generators emit in; keep it stable
 * so generated files and `tools/list`-style outputs are deterministic.
 */
export const ROOT_SCHEMAS = [
  "project",
  "site",
  "page",
  "section",
  "content-entry",
  "snapshot",
  "skill-manifest",
  "taxonomy",
  "term",
  "redirect",
  "asset",
  "menu",
  "analytics-event",
  "analytics-beacon",
  "comment",
  "comment-submission",
  "release",
  "automation",
  "schedule-run",
  "glossary",
  "release-manifest",
  "release-statement",
  "release-keys",
  "release-yank-list",
  "ownership-manifest",
  "catalog-manifest",
  "form-submission",
  "live-frame",
] as const;

export type RootSchemaName = (typeof ROOT_SCHEMAS)[number];

/**
 * Roots whose module the package index re-exports only by these names. The release roots
 * (RFC-0046) keep their local `$defs` local: those definitions are portable copies (`SiteId`,
 * `Capability`, `Sha256Hex`, …) whose generic names would claim the package's public type
 * namespace with meanings that hold only inside a release manifest. Every listed name must be
 * declared by the generated module (gen-ts refuses otherwise).
 */
export const INDEX_EXPORTS: Partial<Record<RootSchemaName, readonly string[]>> = {
  "release-manifest": ["ReleaseManifest", "WorkerArtifact", "BindingTemplate"],
  "release-statement": ["ReleaseStatement", "StatementAsset"],
  "release-keys": ["ReleaseKeys", "ListedKey"],
  "release-yank-list": ["ReleaseYankList"],
};

/**
 * `$defs` a root's module declares although nothing in the root references them: json-schema-to-
 * typescript emits only what the root reaches (its `unreachableDefinitions` does nothing for a
 * root that is a `oneOf`), so gen-ts compiles each from the root's `$defs` and adds the
 * declarations the module lacks. RFC-0058 B4a: `LiveNotices` is what MCP replies on a live node
 * carry (`notices[]`, the tools' output schemas), not part of a frame. Typify emits every `$defs`
 * entry already.
 */
export const EMIT_DEFS: Partial<Record<RootSchemaName, readonly string[]>> = {
  "live-frame": ["LiveNotices", "AuditChannel"],
};

export const COMMON_SCHEMA = "common";
