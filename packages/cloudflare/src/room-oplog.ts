/**
 * A `WorkspaceRoom`'s op log in its own storage (RFC-0058 §6a.3, §9; phase B4a): one key per op
 * (`oplog:e:<seq>`, zero-padded so keys sort by `seq`) and one for the log's meta. Writes go
 * through the synchronous KV API of the object's SQLite, so the output gate holds every reply
 * until the batch holding its op is durable: an acknowledged write survives a crash or an
 * eviction, and the room applies the log again when it is built again. A live body (phase D3)
 * keeps its document at the last stored checkpoint beside the log (`oplog:body`), so its logged
 * steps are committed again on the document they were made on.
 */
import type { LoggedOp, OpLogMeta } from "@cloudhal/core-ts/live";
import type { KeptBody, OpLogStorage } from "@cloudhal/mcp-server/live-room";

const META = "oplog:meta";
const ENTRY = "oplog:e:";
/** D3: a live body's document at its last stored checkpoint (`KeptBody`). */
const BODY = "oplog:body";
const keyOf = (seq: number) => `${ENTRY}${String(seq).padStart(12, "0")}`;

/** The op log over `storage.kv`. */
export function kvOpLog(storage: DurableObjectStorage): OpLogStorage {
  const kv = storage.kv;
  return {
    load() {
      const meta = kv.get<OpLogMeta>(META);
      if (!meta) return undefined;
      const entries: LoggedOp[] = [];
      for (const [, op] of kv.list<LoggedOp>({ prefix: ENTRY })) entries.push(op);
      return { meta, entries };
    },
    save(entries, meta) {
      for (const op of entries) kv.put(keyOf(op.seq), op);
      kv.put(META, meta);
    },
    trim(meta) {
      // The log since the last checkpoint is short (a checkpoint every 50 ops at most).
      for (const [key, op] of kv.list<LoggedOp>({ prefix: ENTRY }))
        if (op.seq <= meta.checkpointed) kv.delete(key);
      kv.put(META, meta);
    },
    saveBody(body) {
      if (body) kv.put(BODY, body);
      else kv.delete(BODY);
    },
    loadBody: () => kv.get<KeptBody>(BODY),
  };
}

/** True when the room's storage holds an op log (it must be applied again on a wake). */
export function hasOpLog(storage: DurableObjectStorage): boolean {
  return storage.kv.get(META) !== undefined;
}
