/**
 * RFC-0058 §4's recovery revision on the store (phase D3b, `writeRecoveryRevision`): the body
 * checks that refused a live room's checkpoints are skipped, the rest is kept (CAS, the contract's
 * 1,000,000 characters, the 5,000-block cap), the room's anchored rows land in the same batch,
 * and only the live room can ask for one.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ContentEntry } from "@cloudhal/core-contracts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { ConflictError, InvariantError, SiteGraphStore, seedStarterSite } from "../src/index.ts";
import { writeRecoveryRevision } from "../src/live/index.ts";

const ADA = { kind: "human" as const, id: "user_recovery001", name: "Ada" };
/** An import, export or call of it (not a mention in a comment). */
const USES = /\bwriteRecoveryRevision[\s,}(]/;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("the recovery revision (D3b)", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let entry: ContentEntry;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    const site = await seedStarterSite(store, { name: "Recovery", slug: "recovery" });
    entry = await store.createContentEntry(
      {
        siteId: site.id,
        collection: "posts",
        slug: "recovery",
        locale: "en",
        status: "draft",
        title: "Recovery",
        body: { format: "markdown", value: "One.\n\nTwo.\n" },
        fields: {},
        tags: [],
        author: ADA,
      },
      { writer: { actor: ADA, via: "studio" } },
    );
  });

  const withBody = (value: string): ContentEntry => ({
    ...entry,
    body: { format: "markdown", value },
  });
  /** One marker row per write, anchored on the node's new hash as a room's audit rows are. */
  const marker = (hash: string) => [
    {
      sql: "INSERT INTO audit (at, actor_kind, actor_id, tool, decision, node_id) SELECT ?, 'system', 'sys_liveroom', 'live_recovery', 'allow', ? WHERE EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)",
      params: [new Date(0).toISOString(), entry.id, entry.id, hash],
    },
  ];
  const markers = async () =>
    (await sql.all("SELECT 1 FROM audit WHERE tool = 'live_recovery' AND node_id = ?", [entry.id]))
      .length;
  const recover = (next: ContentEntry) =>
    writeRecoveryRevision(store, next, {
      writer: { actor: ADA, via: "live" },
      anchored: marker,
    });

  it("stores a body the entry writer refuses, with the room's rows in the same batch", async () => {
    const next = withBody("One.\n\n::nope\n\nTwo.\n");
    await expect(store.updateContentEntry(next)).rejects.toMatchObject({
      code: "unknown_component",
    });
    const saved = await recover(next);
    expect(saved.rev).toBe(entry.rev + 1);
    const stored = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(stored.body.value).toBe("One.\n\n::nope\n\nTwo.\n");
    if (stored.body.format !== "markdown") throw new Error("markdown");
    expect(stored.body.blocks).toHaveLength(3);
    expect(stored.body.blocks?.[1]).toMatchObject({ via: "live", by: { id: ADA.id } });
    expect(await markers()).toBe(1);
  });

  it("keeps CAS: a stale rev is a conflict and writes nothing", async () => {
    await store.updateContentEntry(withBody("Moved.\n"));
    await expect(recover(withBody("::nope\n"))).rejects.toBeInstanceOf(ConflictError);
    expect(((await store.getContentEntry(entry.id)) as ContentEntry).body.value).toBe("Moved.\n");
    expect(await markers()).toBe(0);
  });

  it("keeps the size caps: the contract's characters and the 5,000-block cap", async () => {
    await expect(recover(withBody("x".repeat(1_000_001)))).rejects.toMatchObject({
      name: "ContractValidationError",
    });
    const blocks = Array.from({ length: 5_001 }, (_, i) => `B${i}.`).join("\n\n");
    await expect(recover(withBody(blocks))).rejects.toSatisfy(
      (e) => e instanceof InvariantError && e.code === "too_large",
    );
    expect(((await store.getContentEntry(entry.id)) as ContentEntry).rev).toBe(entry.rev);
    expect(await markers()).toBe(0);
  });

  it("cannot be asked for with a symbol of the same name: the grant is the module's own", async () => {
    const forged = {
      [Symbol("cloudhal.liveRecovery")]: true,
      [Symbol.for("cloudhal.liveRecovery")]: true,
    };
    await expect(
      store.updateContentEntry(withBody("::nope\n"), forged as never),
    ).rejects.toMatchObject({ code: "unknown_component" });
  });

  it("is called from the live room's checkpoint alone, never from REST or MCP writers", () => {
    const callers: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "dist" || name === "generated") continue;
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (/\.(ts|tsx)$/.test(name) && USES.test(readFileSync(file, "utf8")))
          callers.push(path.relative(ROOT, file));
      }
    };
    for (const group of ["packages", "apps"])
      for (const pkg of readdirSync(path.join(ROOT, group))) {
        const src = path.join(ROOT, group, pkg, "src");
        if (statSync(path.join(ROOT, group, pkg)).isDirectory() && safeIsDir(src)) walk(src);
      }
    expect(callers.sort()).toEqual([
      "packages/core-ts/src/live/index.ts",
      "packages/core-ts/src/store/recovery-write.ts",
      "packages/mcp-server/src/live-room-checkpoint.ts",
    ]);
  });
});

function safeIsDir(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
