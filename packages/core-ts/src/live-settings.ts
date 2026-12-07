/**
 * RFC-0058 §11: a site's `live` setting, how much of the live workspace it has. The levels follow
 * the rollout and each includes the ones before it: `off` (today's behaviour, the default),
 * `presence` (phase A), `coordination` (phase B: claims, work items, Stop and Take over); phase D
 * adds `bodies` to the end of `LIVE_LEVELS`.
 *
 * Table `live_settings` (migration `0037_audit_live`): one row per site, a missing row = off, CAS on
 * `rev`, every write one statement (AGENTS.md rule 4). It is an operational setting like the form
 * settings, not graph data, so a snapshot rollback never changes it: turning it down is the
 * rollback. Worker-safe.
 */
import type { SqlDriver } from "@cloudhal/storage";

/** The levels in rollout order; each includes the ones before it. Append, never reorder. */
export const LIVE_LEVELS = ["off", "presence", "coordination"] as const;
export type LiveLevel = (typeof LIVE_LEVELS)[number];

export interface LiveSettings {
  siteId: string;
  live: LiveLevel;
  /** 0 until first saved. */
  rev: number;
  updatedAt?: string;
  updatedBy?: string;
}

export class LiveSettingsError extends Error {
  readonly code: "invalid" | "conflict";
  constructor(code: LiveSettingsError["code"], message: string) {
    super(message);
    this.name = "LiveSettingsError";
    this.code = code;
  }
}

export const isLiveLevel = (value: unknown): value is LiveLevel =>
  (LIVE_LEVELS as readonly unknown[]).includes(value);

/** Whether `level` includes `wanted` (`presence` includes `off`'s behaviour and its own). */
export const liveAtLeast = (level: LiveLevel, wanted: LiveLevel): boolean =>
  LIVE_LEVELS.indexOf(level) >= LIVE_LEVELS.indexOf(wanted);

/**
 * A stored level this release does not know was written by a later one; since levels only add,
 * it reads as the highest level known here.
 */
function levelOf(stored: string): LiveLevel {
  return isLiveLevel(stored) ? stored : (LIVE_LEVELS[LIVE_LEVELS.length - 1] as LiveLevel);
}

interface Row extends Record<string, unknown> {
  live: string;
  rev: number;
  updated_at: string;
  updated_by: string;
}

export class LiveSettingsStore {
  readonly #sql: SqlDriver;
  readonly #now: () => Date;

  constructor(sql: SqlDriver, options: { now?: () => Date } = {}) {
    this.#sql = sql;
    this.#now = options.now ?? (() => new Date());
  }

  /** The stored settings, or the defaults (`rev: 0`, `off`). */
  async settings(siteId: string): Promise<LiveSettings> {
    const row = await this.#sql.get<Row>(
      "SELECT live, rev, updated_at, updated_by FROM live_settings WHERE site_id = ?",
      [siteId],
    );
    if (!row) return { siteId, live: "off", rev: 0 };
    return {
      siteId,
      live: levelOf(row.live),
      rev: row.rev,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    };
  }

  /** The site's level (`off` when never saved). */
  async level(siteId: string): Promise<LiveLevel> {
    return (await this.settings(siteId)).live;
  }

  /**
   * Saves `live` over the settings read at `rev` (0: never saved). One statement: `rev` 0 inserts
   * the first row, later writes need the current `rev`; a stale `rev` throws `conflict` and
   * changes nothing.
   */
  async save(
    siteId: string,
    live: unknown,
    rev: number,
    by: string,
  ): Promise<{ before: LiveSettings; after: LiveSettings }> {
    if (!isLiveLevel(live))
      throw new LiveSettingsError("invalid", `live: one of ${LIVE_LEVELS.join(", ")}`);
    if (!Number.isInteger(rev) || rev < 0)
      throw new LiveSettingsError("invalid", "rev: the revision you read (0 for never saved)");
    const before = await this.settings(siteId);
    const at = this.#now().toISOString();
    const res =
      rev === 0
        ? await this.#sql.run(
            "INSERT INTO live_settings (site_id, live, rev, updated_at, updated_by) VALUES (?, ?, 1, ?, ?) ON CONFLICT (site_id) DO NOTHING",
            [siteId, live, at, by],
          )
        : await this.#sql.run(
            "UPDATE live_settings SET live = ?, rev = rev + 1, updated_at = ?, updated_by = ? WHERE site_id = ? AND rev = ?",
            [live, at, by, siteId, rev],
          );
    if (res.changes !== 1)
      throw new LiveSettingsError("conflict", "the live setting changed somewhere else");
    return { before, after: { siteId, live, rev: rev + 1, updatedAt: at, updatedBy: by } };
  }
}
