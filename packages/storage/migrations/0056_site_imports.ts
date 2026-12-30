import type { Migration } from "../src/migrate.ts";

/**
 * An import sent in pages (RFC-0063 §3, #986): what `cloudhal push` has sent so far. Nothing but
 * an import reads these tables, and the site changes only in the commit, one atomic batch.
 *
 * - `site_imports`: one row per site, so a new import replaces the one before. `state` is `open`
 *   or `committed`; its NOT NULL is the guard of every write (a NULL aborts the batch). `plan` is
 *   what the commit needs beside the nodes, as JSON; `result` its answer, for a repeated commit.
 * - `site_import_nodes`: only nodes that differ. `base_hash` is what the site held when the push
 *   read it (NULL: nothing); without a `body` the node is deleted. `meta` holds the row's other
 *   columns, `refs` its `asset_refs` and `entry_refs` rows.
 * - `site_import_bodies`: bodies checked in this import, which a tree record may name.
 *
 * The next import or sweep of the site drops the rows. All three are rowid tables, because a site
 * delete pages by rowid.
 */
export const migration0056SiteImports: Migration = {
  name: "0056_site_imports",
  sql: `
CREATE TABLE site_imports (
  site_id TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  mode TEXT NOT NULL,
  state TEXT NOT NULL,
  plan TEXT,
  result TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE site_import_nodes (
  site_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  base_hash TEXT,
  body TEXT,
  meta TEXT,
  refs TEXT,
  PRIMARY KEY (site_id, node_id)
);
CREATE TABLE site_import_bodies (
  site_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  node_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (site_id, hash)
);
`,
};
