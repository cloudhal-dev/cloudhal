/**
 * Snapshot rows as older writers left them (RFC-0059 1b-3, #685), for tests. Writers now store the
 * header only when a row has a tree, so a test that wants an older row writes its v1 body back.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { canonicalJson } from "../src/hash.ts";
import type { SiteGraphStore } from "../src/index.ts";

async function v1Bodies(store: SiteGraphStore, sql: SqlDriver, ids?: readonly string[]) {
  const all = ids ?? (await sql.all<{ id: string }>("SELECT id FROM snapshots")).map((r) => r.id);
  const out: [string, string][] = [];
  for (const id of all) {
    const snap = await store.getSnapshot(id);
    if (snap) out.push([id, canonicalJson(snap)]);
  }
  return out;
}

/** As if `ids` (every row by default) were written before trees: the v1 body, no tree columns. */
export async function asUntreedRows(
  store: SiteGraphStore,
  sql: SqlDriver,
  ids?: readonly string[],
): Promise<void> {
  for (const [id, body] of await v1Bodies(store, sql, ids))
    await sql.run(
      "UPDATE snapshots SET body = ?, root = NULL, tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
      [body, id],
    );
}

/** As if `ids` (every row by default) were written by 0.14–0.16: a tree, and `nodes` inline too. */
export async function withInlineNodes(
  store: SiteGraphStore,
  sql: SqlDriver,
  ids?: readonly string[],
): Promise<void> {
  for (const [id, body] of await v1Bodies(store, sql, ids))
    await sql.run("UPDATE snapshots SET body = ? WHERE id = ?", [body, id]);
}

/** Whether the stored row of `id` still carries `nodes` in its body. */
export async function hasInlineNodes(sql: SqlDriver, id: string): Promise<boolean> {
  const row = await sql.get<{ t: string | null }>(
    "SELECT json_type(body, '$.nodes') AS t FROM snapshots WHERE id = ?",
    [id],
  );
  return (row?.t ?? null) !== null;
}
