/**
 * What a snapshot does after another one landed first (RFC-0059, amendment A4, #942).
 *
 * It asks whether the winner took its changes along; then a save is done. If not, one of the losers
 * at a time becomes the site's **recorder** (a row that lapses on its own) and tries again at once,
 * while the others wait a random, growing time and ask again: the recorder's snapshot holds their
 * changes too. A snapshot that needs a row of its own waits once at most, then tries again beside
 * the recorder. After two seconds of that, a snapshot stops asking to be first.
 *
 * The recorder saves work and decides nothing: the head guard alone keeps the history right. No
 * lock or transaction is held while a call waits. In a Worker and a Durable Object the wait is a
 * timer other requests run beside; on Node the same.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import type { SnapshotHeader } from "../snapshot-refs.ts";
import { ownVersions } from "./snapshot-authors.ts";

/** The clock, the timer and the dice of the waits; injectable, so tests do not sleep. */
export interface SnapshotWaits {
  readonly sleep: (ms: number) => Promise<void>;
  /** Milliseconds; only differences count. */
  readonly clock: () => number;
  /** 0 to 1, as `Math.random`. */
  readonly random: () => number;
}

export const REAL_WAITS: SnapshotWaits = {
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  clock: () => Date.now(),
  random: () => Math.random(),
};

/** The longest wait after the first miss, the second, …; the last one from then on. */
export const WAIT_CAPS_MS: readonly number[] = [50, 100, 200, 400];
/** How long after its first miss a snapshot still asks to be first. */
export const GUARDED_FOR_MS = 2_000;

/** One operation's misses. */
export class Contention {
  readonly #waits: SnapshotWaits;
  #misses = 0;
  #waited = 0;
  #since: number | undefined;

  constructor(waits: SnapshotWaits) {
    this.#waits = waits;
  }

  get misses(): number {
    return this.#misses;
  }

  /** It has neither missed nor waited yet. */
  get idle(): boolean {
    return this.#since === undefined;
  }

  /** Two seconds with a miss are over: the next try does not ask to be first. */
  get spent(): boolean {
    return this.#misses > 0 && this.late;
  }

  /** Two seconds since the first miss, or since it began to wait for the recorder. */
  get late(): boolean {
    return this.#since !== undefined && this.#waits.clock() - this.#since >= GUARDED_FOR_MS;
  }

  miss(): void {
    this.#misses++;
    this.#since ??= this.#waits.clock();
  }

  /** Waits a random part of the step's cap, never past the two seconds. */
  async wait(): Promise<void> {
    const now = this.#waits.clock();
    this.#since ??= now;
    const cap = WAIT_CAPS_MS[Math.min(this.#waited, WAIT_CAPS_MS.length - 1)] ?? 0;
    this.#waited++;
    const left = Math.max(0, this.#since + GUARDED_FOR_MS - now);
    await this.#waits.sleep(Math.min(left, Math.ceil(this.#waits.random() * cap)));
  }
}

/** A version of a node: what a mark names. */
export interface Version {
  readonly id: string;
  /** `''` for a deletion. */
  readonly hash: string;
}

export interface AfterMiss {
  /** A snapshot of an earlier try that is there after all: its batch landed late (#324). */
  readonly landed: string | undefined;
  /** Once none of the versions asked about has its mark: the snapshot that holds them. */
  readonly holder: SnapshotHeader | undefined;
  /** No other call is the site's recorder now. */
  readonly free: boolean;
}

/** How long a recorder has before another may take over (about ten tries at 10 ms a call). */
export const RECORDER_SECONDS = 1;
/** The database's clock: one for every isolate. */
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** Makes `holder` the site's recorder, or renews it; false when another one is. */
export async function takeRecorder(
  sql: SqlDriver,
  siteId: string,
  holder: string,
): Promise<boolean> {
  const taken = await sql.run(
    `INSERT INTO snapshot_recorder (site_id, holder, until)
SELECT id, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+${RECORDER_SECONDS} seconds') FROM nodes WHERE id = ? AND kind = 'site'
ON CONFLICT (site_id) DO UPDATE SET holder = excluded.holder, until = excluded.until
WHERE holder = excluded.holder OR until <= ${NOW}`,
    [holder, siteId],
  );
  return taken.changes === 1;
}

/** Lets the next one record; with `when`, only once the holder's snapshot is there. */
export const releaseRecorder = (
  siteId: string,
  holder: string,
  when?: SqlStatement,
): SqlStatement => ({
  sql: `DELETE FROM snapshot_recorder WHERE site_id = ? AND holder = ?${when ? ` AND ${when.sql}` : ""}`,
  params: [siteId, holder, ...(when?.params ?? [])],
});

/**
 * The snapshot that holds the version `v` once its mark is gone: the one whose history names it,
 * else the site's newest (a later write replaced the version before any snapshot took it).
 */
const HOLDER = `SELECT json_remove(s.body, '$.nodes') FROM snapshots AS s WHERE s.id = coalesce(
  (SELECT h.snapshot_id FROM node_history AS h JOIN snapshots AS x ON x.id = h.snapshot_id
   WHERE h.site_id = v.site AND h.node_id = v.node
     AND CASE WHEN v.hash = '' THEN h.change = 'removed' ELSE h.hash = v.hash AND h.change <> 'removed' END
   ORDER BY h.created_at DESC, h.snapshot_id DESC LIMIT 1),
  (SELECT id FROM snapshots WHERE site_id = v.site ORDER BY created_at DESC, rowid DESC LIMIT 1))`;

/** In one read: is a try there after all, who holds `versions` now, and is anyone recording? */
export async function afterMiss(
  sql: SqlDriver,
  siteId: string,
  o: {
    readonly tries: readonly string[];
    readonly versions: readonly Version[];
    /** The caller as a recorder. */
    readonly me?: string | undefined;
  },
): Promise<AfterMiss> {
  const first = o.versions[0];
  const row = await sql.get<{ landed: string | null; holder: string | null; busy: number }>(
    `SELECT (SELECT id FROM snapshots WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1) AS landed,
  CASE WHEN v.node IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM json_each(?) AS j CROSS JOIN site_dirty AS d
    WHERE d.site_id = v.site AND d.node_id = json_extract(j.value, '$[0]')
      AND d.hash = json_extract(j.value, '$[1]')
  ) THEN (${HOLDER}) END AS holder,
  EXISTS (SELECT 1 FROM snapshot_recorder AS r
    WHERE r.site_id = v.site AND r.holder IS NOT ? AND r.until > ${NOW}) AS busy
FROM (SELECT ? AS site, ? AS node, ? AS hash) AS v`,
    [
      JSON.stringify(o.tries),
      JSON.stringify(o.versions.map((v) => [v.id, v.hash])),
      o.me ?? null,
      siteId,
      first?.id ?? null,
      first?.hash ?? null,
    ],
  );
  return { landed: row?.landed ?? undefined, holder: headerOf(row?.holder), free: row?.busy !== 1 };
}

const headerOf = (text: string | null | undefined): SnapshotHeader | undefined =>
  text ? (JSON.parse(text) as SnapshotHeader) : undefined;

/** The snapshot that holds a save whose marks were gone before it could ask for them. */
export async function newestHeader(
  sql: SqlDriver,
  siteId: string,
): Promise<SnapshotHeader | undefined> {
  const row = await sql.get<{ body: string }>(
    "SELECT json_remove(body, '$.nodes') AS body FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    [siteId],
  );
  return headerOf(row?.body);
}

/** The versions of `actor` that no snapshot holds yet: read alone, before a save's own try. */
export const readOwnVersions = async (
  sql: SqlDriver,
  siteId: string,
  actor: Actor,
): Promise<Version[]> =>
  ownVersions(
    await sql.all<{ id: string; hash: string; actor: string | null; at: string }>(
      "SELECT node_id AS id, hash, actor, at FROM site_dirty WHERE site_id = ?",
      [siteId],
    ),
    actor,
  );

/** What this process counted, for `/api/metrics` (numbers only, no site or writer). */
export interface SnapshotCounts {
  /** Tries that another snapshot was ahead of. */
  retries: number;
  /** Snapshots written without being first, after two seconds of misses. */
  unguarded: number;
  /** Saves another snapshot had recorded: they wrote none of their own. */
  merged: number;
}

export const SNAPSHOT_COUNTS: SnapshotCounts = { retries: 0, unguarded: 0, merged: 0 };
