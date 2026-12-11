/**
 * RFC-0058 §11: a site's `live` setting, how much of the live workspace it has. The levels follow
 * the rollout and each includes the ones before it: `off` (today's behaviour, the default),
 * `presence` (phase A), `coordination` (phase B: claims, work items, Stop and Take over) and
 * `bodies` (phase D: live bodies, selectable since phase D7 once §11a's gates were green). A save
 * may ask only for a level in `LIVE_SELECTABLE`; a level a release knows but does not turn on yet
 * is refused (`unavailable`), and a stored level this release does not know reads as the highest
 * one it does.
 *
 * Table `live_settings` (migration `0037_audit_live`): one row per site, a missing row = off, CAS on
 * `rev`, every write one statement (AGENTS.md rule 4). It is an operational setting like the form
 * settings, not graph data, so a snapshot rollback never changes it: turning it down is the
 * rollback. Worker-safe.
 *
 * Phase B4b adds `maxAgents` (`live.maxAgents`, RFC-0058 §6a.7: the agent identities one principal
 * may run on a node at once; default 50, column `max_agents` of migration `0039_live_landings`,
 * null = the default). It is the owner's to change (the API checks the role).
 */
import type { SqlDriver } from "@cloudhal/storage";
import { MAX_AGENTS_PER_PRINCIPAL } from "./live/limits.ts";

/** The levels in rollout order; each includes the ones before it. Append, never reorder. */
export const LIVE_LEVELS = ["off", "presence", "coordination", "bodies"] as const;
export type LiveLevel = (typeof LIVE_LEVELS)[number];

/**
 * The levels a save may ask for, in rollout order: the known ones whose phase is on. RFC-0058
 * phase D7 appended `bodies` after §11a's gates were green on nightly-size runs. Every known level
 * is selectable today; a level added later stays out of this list until its phase is on, and a
 * save asking for it is refused with `unavailable` (the API's 409 `level_unavailable`).
 */
export const LIVE_SELECTABLE: readonly LiveLevel[] = ["off", "presence", "coordination", "bodies"];

export interface LiveSettings {
  siteId: string;
  live: LiveLevel;
  /** `live.maxAgents`: agent identities per principal per node (default 50). */
  maxAgents: number;
  /** 0 until first saved. */
  rev: number;
  updatedAt?: string;
  updatedBy?: string;
}

export class LiveSettingsError extends Error {
  /** `unavailable`: a known level this release does not turn on yet (`LIVE_SELECTABLE`). */
  readonly code: "invalid" | "conflict" | "unavailable";
  constructor(code: LiveSettingsError["code"], message: string) {
    super(message);
    this.name = "LiveSettingsError";
    this.code = code;
  }
}

/** One save of the live settings (`maxAgents` left out keeps the current one). */
export interface LiveSettingsChange {
  live: unknown;
  /** The revision read (0: never saved). */
  rev: number;
  by: string;
  maxAgents?: unknown;
}

/** The bounds of `live.maxAgents`. */
export const MAX_AGENTS_RANGE = { min: 1, max: 1_000 } as const;

const isMaxAgents = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= MAX_AGENTS_RANGE.min &&
  (value as number) <= MAX_AGENTS_RANGE.max;

export const isLiveLevel = (value: unknown): value is LiveLevel =>
  (LIVE_LEVELS as readonly unknown[]).includes(value);

/** Whether a save may ask for `level` now (`LIVE_SELECTABLE`, or the store's own list). */
export const isSelectableLevel = (
  level: LiveLevel,
  selectable: readonly LiveLevel[] = LIVE_SELECTABLE,
): boolean => selectable.includes(level);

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
  max_agents: number | null;
  rev: number;
  updated_at: string;
  updated_by: string;
}

export class LiveSettingsStore {
  readonly #sql: SqlDriver;
  readonly #now: () => Date;
  readonly #selectable: readonly LiveLevel[];

  /**
   * `selectable` narrows the levels a save may ask for (default `LIVE_SELECTABLE`); tests use it
   * to hold a level back as a later phase would.
   */
  constructor(
    sql: SqlDriver,
    options: { now?: () => Date; selectable?: readonly LiveLevel[] } = {},
  ) {
    this.#sql = sql;
    this.#now = options.now ?? (() => new Date());
    this.#selectable = options.selectable ?? LIVE_SELECTABLE;
  }

  /** The stored settings, or the defaults (`rev: 0`, `off`). */
  async settings(siteId: string): Promise<LiveSettings> {
    const row = await this.#sql.get<Row>(
      "SELECT live, max_agents, rev, updated_at, updated_by FROM live_settings WHERE site_id = ?",
      [siteId],
    );
    if (!row) return { siteId, live: "off", maxAgents: MAX_AGENTS_PER_PRINCIPAL, rev: 0 };
    return {
      siteId,
      live: levelOf(row.live),
      maxAgents: isMaxAgents(row.max_agents) ? row.max_agents : MAX_AGENTS_PER_PRINCIPAL,
      rev: row.rev,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    };
  }

  /** The site's level (`off` when never saved). */
  async level(siteId: string): Promise<LiveLevel> {
    return (await this.settings(siteId)).live;
  }

  /** Saves `live` over the settings read at `rev` (0: never saved); `maxAgents` stays. */
  save(
    siteId: string,
    live: unknown,
    rev: number,
    by: string,
  ): Promise<{ before: LiveSettings; after: LiveSettings }> {
    return this.update(siteId, { live, rev, by });
  }

  /**
   * Saves `live` (and `maxAgents`, when given; else it stays) over the settings read at `rev`
   * (0: never saved). One statement: `rev` 0 inserts the first row, later writes need the current
   * `rev`; a stale `rev` throws `conflict` and changes nothing. A level not selectable yet throws
   * `unavailable`, unless the site is already at it (a save that only changes `maxAgents`).
   */
  async update(
    siteId: string,
    change: LiveSettingsChange,
  ): Promise<{ before: LiveSettings; after: LiveSettings }> {
    const { live, rev, by, maxAgents: asked } = change;
    if (!isLiveLevel(live))
      throw new LiveSettingsError("invalid", `live: one of ${LIVE_LEVELS.join(", ")}`);
    if (!Number.isInteger(rev) || rev < 0)
      throw new LiveSettingsError("invalid", "rev: the revision you read (0 for never saved)");
    if (asked !== undefined && !isMaxAgents(asked))
      throw new LiveSettingsError(
        "invalid",
        `maxAgents: a whole number from ${MAX_AGENTS_RANGE.min} to ${MAX_AGENTS_RANGE.max}`,
      );
    const before = await this.settings(siteId);
    if (!isSelectableLevel(live, this.#selectable) && live !== before.live)
      throw new LiveSettingsError(
        "unavailable",
        `live: ${live} is not available yet; one of ${this.#selectable.join(", ")}`,
      );
    const maxAgents = (asked as number | undefined) ?? before.maxAgents;
    const at = this.#now().toISOString();
    const res =
      rev === 0
        ? await this.#sql.run(
            "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT (site_id) DO NOTHING",
            [siteId, live, maxAgents, at, by],
          )
        : await this.#sql.run(
            "UPDATE live_settings SET live = ?, max_agents = ?, rev = rev + 1, updated_at = ?, updated_by = ? WHERE site_id = ? AND rev = ?",
            [live, maxAgents, at, by, siteId, rev],
          );
    if (res.changes !== 1)
      throw new LiveSettingsError("conflict", "the live setting changed somewhere else");
    return {
      before,
      after: { siteId, live, maxAgents, rev: rev + 1, updatedAt: at, updatedBy: by },
    };
  }
}
