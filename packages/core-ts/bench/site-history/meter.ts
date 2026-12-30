/**
 * What a save costs, counted where Cloudflare counts it: calls that leave the Worker (a D1 query or
 * batch, a call to the object, a blob request), and the rows SQLite reports read and written
 * (`meta.rows_read`/`rows_written` on D1, the cursor's on the object). `rttMs` adds a wait before
 * each call that would cross the network, since Miniflare has none. Nothing is timed in here: the
 * Worker's clock stands still between I/O events, so `scenarios.ts` times whole requests from Node.
 */
import { type BlobStore, MemoryBlobStore } from "@cloudhal/storage";

/** On every answer of the bench Worker: the D1 rows its request wrote. */
export const WRITTEN_HEADER = "x-bench-rows-written";

export interface Counts {
  d1Calls: number;
  d1Statements: number;
  d1Read: number;
  d1Written: number;
  objectCalls: number;
  objectRead: number;
  objectWritten: number;
  blobCalls: number;
  /** Snapshots that fell back to reading every node with its body (`readAll`). */
  fullReads: number;
  /** Snapshots refused (another one landed first): each is tried again. */
  retries: number;
  /** Snapshots written without the condition that their parent is still the newest. */
  unguarded: number;
}

export const zeroCounts = (): Counts => ({
  d1Calls: 0,
  d1Statements: 0,
  d1Read: 0,
  d1Written: 0,
  objectCalls: 0,
  objectRead: 0,
  objectWritten: 0,
  blobCalls: 0,
  fullReads: 0,
  retries: 0,
  unguarded: 0,
});

export const pause = (ms: number): Promise<void> =>
  ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();

/** What a guarded snapshot's INSERT asks: whether the parent it was made from is still the newest. */
const ON_HEAD = "ORDER BY created_at DESC, rowid DESC LIMIT 1) IS ?";

interface Raw {
  readonly raw: D1PreparedStatement;
  readonly sql: string;
}

/** `db`, counting into `counts`. Only the methods `D1Driver` calls. */
export function meteredD1(db: D1Database, counts: Counts, rttMs = 0): D1Database {
  const call = async <T>(statements: number, run: () => Promise<T>): Promise<T> => {
    counts.d1Calls++;
    counts.d1Statements += statements;
    await pause(rttMs);
    return run();
  };
  const add = (r: D1Result) => {
    counts.d1Read += r.meta.rows_read ?? 0;
    counts.d1Written += r.meta.rows_written ?? 0;
  };
  const all = async (s: Raw) => {
    if (s.sql.includes("hash, body, CASE WHEN kind")) counts.fullReads++;
    const r = await call(1, () => s.raw.all());
    add(r);
    return r;
  };
  const wrap = (raw: D1PreparedStatement, sql: string) => {
    const s: Raw = { raw, sql };
    return Object.assign(s, {
      bind: (...params: unknown[]) => wrap(raw.bind(...params), sql),
      all: () => all(s),
      run: () => all(s),
      first: async () => (await all(s)).results[0] ?? null,
    });
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: async (list: Raw[]) => {
      const results = await call(list.length, () => db.batch(list.map((s) => s.raw)));
      for (const r of results) add(r);
      if (list[0]?.sql.startsWith("INSERT INTO snapshots")) {
        if (results[0]?.meta.changes === 0) counts.retries++;
        else if (!list[0].sql.includes(ON_HEAD)) counts.unguarded++;
      }
      return results;
    },
    exec: (sql: string) => db.exec(sql),
  } as unknown as D1Database;
}

/** The object's storage, with every cursor's row counts added to `counts` once it is read. */
export function meteredStorage(
  storage: DurableObjectStorage,
  counts: { read: number; written: number },
): DurableObjectStorage {
  const sql = {
    exec: (query: string, ...params: unknown[]) => {
      const cursor = storage.sql.exec(query, ...params);
      const rows = cursor.toArray();
      counts.read += cursor.rowsRead;
      counts.written += cursor.rowsWritten;
      return { toArray: () => rows, one: () => rows[0] };
    },
    get databaseSize() {
      return storage.sql.databaseSize;
    },
  };
  return {
    sql,
    transactionSync: <T>(run: () => T) => storage.transactionSync(run),
  } as unknown as DurableObjectStorage;
}

/** Bodies held in the isolate: the same in every arm, so only the calls are counted. */
const bodies = new MemoryBlobStore();
export function meteredBlobs(counts: Counts, rttMs = 0): BlobStore {
  const count = async () => {
    counts.blobCalls++;
    await pause(rttMs);
  };
  return {
    name: "memory",
    get: (key) => count().then(() => bodies.get(key)),
    head: (key) => count().then(() => bodies.head(key)),
    put: (key, data, options) => count().then(() => bodies.put(key, data, options)),
    delete: (key) => bodies.delete(key),
    list: (prefix) => bodies.list(prefix),
    listPage: (prefix, options) => bodies.listPage(prefix, options),
  };
}
