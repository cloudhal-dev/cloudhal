import type { Migration } from "../src/migrate.ts";

/**
 * RFC-0048 §6: agents' signed upload links share `media_uploads` with Studio's tickets (RFC-0004
 * §5.5). Additive: Studio's rows keep `purpose = 'studio'` and leave the new columns null.
 *
 * - `purpose`: `studio` (a person's ticket, `open` → `used`) or `agent` (`open` → `receiving` →
 *   `received` → `completed`, or `abandoned`);
 * - `attempts`: PUTs refused after the row was claimed (at most 3, then the link is spent);
 * - `complete_by`: agent rows: received bytes wait for `complete_upload` until then (their blob
 *   lease ends there too);
 * - `received`: JSON of what the PUT stored (`sha256`, `originalSha256`, `bytes`, `mediaType`,
 *   `kind`, `image`, `warnings`);
 * - `asset_id`: the asset `complete_upload` created or found (a repeated call answers it again).
 */
export const migration0035AgentUploads: Migration = {
  name: "0035_agent_uploads",
  sql: `
ALTER TABLE media_uploads ADD COLUMN purpose TEXT NOT NULL DEFAULT 'studio';
ALTER TABLE media_uploads ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media_uploads ADD COLUMN complete_by TEXT;
ALTER TABLE media_uploads ADD COLUMN received TEXT;
ALTER TABLE media_uploads ADD COLUMN asset_id TEXT;
CREATE INDEX media_uploads_site_open ON media_uploads (site_id, state);
`,
};
