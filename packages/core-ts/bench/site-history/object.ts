/**
 * The smallest `SiteHistory` (RFC-0059 §7) that gives honest numbers: the product's history tables,
 * with their own indexes, on `DoSqliteDriver`; `record` for a dirty set; and the move of a site's
 * rows from D1 on the object's alarm. Not product code: no `history` flag, reconcile, sweep, squash
 * or way back.
 */
import { DurableObject } from "cloudflare:workers";
import type { SqlDriver } from "@cloudhal/storage";
import { DoSqliteDriver } from "@cloudhal/storage/do-sqlite";
import { reachedBuckets } from "../../src/gc/sweep-buckets.ts";
import { meteredStorage } from "./meter.ts";
import { copyPage, type MoveCursor, type MoveLog, type MoveOptions, nextTable } from "./move.ts";
import { type Recorded, type RecordInput, recordDirty } from "./patch.ts";

export interface BenchEnv {
  DB: D1Database;
  HISTORY: DurableObjectNamespace<SiteHistory>;
  /** On Miniflare: no token asked. */
  OPEN?: boolean;
  /** Deployed: what `authorization: Bearer` has to say. */
  TOKEN?: string;
  /** `busy.ts` on Node: this driver instead of `DB`. */
  SQL?: SqlDriver;
}

export interface ObjectRecorded extends Recorded {
  readonly read: number;
  readonly written: number;
}

interface MoveState extends MoveOptions {
  readonly cursor: MoveCursor;
  readonly log: MoveLog;
}

export class SiteHistory extends DurableObject<BenchEnv> {
  readonly #rows = { read: 0, written: 0 };
  readonly #sql = new DoSqliteDriver(meteredStorage(this.ctx.storage, this.#rows));
  /** Every write waits for the one before: an `await` between the read and the batch must not
   * let a second call patch the same parent. */
  #turn: Promise<unknown> = Promise.resolve();

  /** Runs the D1 schema's own statements for the history tables. */
  async create(ddl: readonly string[]): Promise<void> {
    for (const sql of ddl) this.ctx.storage.sql.exec(sql);
  }

  ping(): number {
    return 1;
  }

  record(input: RecordInput): Promise<ObjectRecorded> {
    const next = this.#turn.then(async () => {
      const { read, written } = this.#rows;
      const r = await recordDirty(this.#sql, input);
      return { ...r, read: this.#rows.read - read, written: this.#rows.written - written };
    });
    this.#turn = next.catch(() => {});
    return next;
  }

  /** One read in the object's database, for the checks and the sweep's live set. */
  async query(sql: string, params: readonly (string | number)[]): Promise<unknown[]> {
    return this.#sql.all(sql, params);
  }

  /** The sweep's live set (`sweep-buckets.ts`) as the object's own job would read it. */
  async liveSet(siteId: string): Promise<{ hashes: number; read: number }> {
    const before = this.#rows.read;
    const rows = await this.#sql.all(
      `${reachedBuckets("s.site_id = ? AND s.tree IS NOT NULL")} SELECT hash FROM live`,
      [siteId, siteId],
    );
    return { hashes: rows.length, read: this.#rows.read - before };
  }

  size(): number {
    return this.ctx.storage.sql.databaseSize;
  }

  /** Starts (or, with `since`, tops up) the copy of a site's history from D1. */
  async startMove(options: MoveOptions): Promise<void> {
    const state: MoveState = {
      ...options,
      cursor: { table: 0, after: [] },
      log: { alarms: [], calls: 0, d1Read: 0, statements: 0, written: 0, rows: 0, bytes: 0 },
    };
    await this.ctx.storage.put("move", state);
    await this.ctx.storage.setAlarm(Date.now());
  }

  async moveState(): Promise<{ done: boolean; log: MoveLog } | undefined> {
    const s = await this.ctx.storage.get<MoveState>("move");
    return s && { done: nextTable(s.cursor) === undefined, log: s.log };
  }

  /** One alarm: pages until its budget is spent, then the next alarm goes on from the cursor. */
  override async alarm(): Promise<void> {
    const state = await this.ctx.storage.get<MoveState>("move");
    if (!state) return;
    let { cursor } = state;
    const log: MoveLog = { ...state.log, alarms: [...state.log.alarms] };
    const t0 = Date.now();
    const before = this.#rows.written;
    while (nextTable(cursor) !== undefined && Date.now() - t0 < state.alarmMs)
      cursor = await copyPage({ db: this.env.DB, sql: this.#sql, cursor, options: state, log });
    log.written += this.#rows.written - before;
    log.alarms.push(Date.now() - t0);
    await this.ctx.storage.put("move", { ...state, cursor, log } satisfies MoveState);
    if (nextTable(cursor) !== undefined) await this.ctx.storage.setAlarm(Date.now());
  }
}
