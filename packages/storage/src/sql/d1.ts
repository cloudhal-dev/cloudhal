import {
  assertBatchLimits,
  assertStatementLimits,
  type RunResult,
  type SqlDriver,
  type SqlStatement,
  type SqlValue,
  StorageError,
} from "../types.ts";
import { isReadOnlySql, retryRead } from "./d1-retry.ts";

export interface D1DriverOptions {
  /** Waits between attempts of a read that failed in transit (`d1-retry.ts`); `[]` turns it off. */
  readonly readRetryDelaysMs?: readonly number[];
  /** Told of every statement or batch that failed (after any retries): store-error metrics (#293). */
  readonly onError?: (error: unknown) => void;
}

/**
 * Cloudflare D1 adapter. Expects the `D1Database` binding from the Worker environment. `get` and
 * `all` of a read-only statement are retried, bounded, when D1 lost the request in transit (its
 * object moving to another instance or machine); writes never are.
 */
export class D1Driver implements SqlDriver {
  readonly name = "d1";
  readonly #db: D1Database;
  readonly #delays: readonly number[] | undefined;
  readonly #onError: ((error: unknown) => void) | undefined;

  constructor(db: D1Database, options: D1DriverOptions = {}) {
    this.#db = db;
    this.#delays = options.readRetryDelaysMs;
    this.#onError = options.onError;
  }

  async #watch<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.#onError?.(error);
      throw error;
    }
  }

  #read<T>(sql: string, read: () => Promise<T>): Promise<T> {
    return this.#watch(() => (isReadOnlySql(sql) ? retryRead(read, this.#delays) : read()));
  }

  #prepare(sql: string, params: readonly SqlValue[] = []): D1PreparedStatement {
    assertStatementLimits(sql, params);
    return this.#db.prepare(sql).bind(...params);
  }

  async get<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T | undefined> {
    const statement = this.#prepare(sql, params);
    const row = await this.#read(sql, () => statement.first<T>());
    return row ?? undefined;
  }

  async all<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    const statement = this.#prepare(sql, params);
    const res = await this.#read(sql, () => statement.all<T>());
    return res.results;
  }

  async run(sql: string, params?: readonly SqlValue[]): Promise<RunResult> {
    const statement = this.#prepare(sql, params);
    return toRunResult(await this.#watch(() => statement.run()));
  }

  async batch(statements: readonly SqlStatement[]): Promise<RunResult[]> {
    assertBatchLimits(statements);
    const prepared = statements.map((s) => this.#prepare(s.sql, s.params));
    let results: D1Result[];
    try {
      results = await this.#watch(() => this.#db.batch(prepared));
    } catch (cause) {
      throw new StorageError(`batch failed: ${(cause as Error).message}`, cause);
    }
    return results.map(toRunResult);
  }

  async exec(sql: string): Promise<void> {
    await this.#watch(() => this.#db.exec(sql));
  }

  async close(): Promise<void> {
    // D1 bindings are owned by the runtime; nothing to release.
  }
}

function toRunResult(res: D1Result): RunResult {
  const meta = res.meta as { changes?: number; last_row_id?: number };
  return { changes: meta.changes ?? 0, lastRowId: meta.last_row_id ?? null };
}
