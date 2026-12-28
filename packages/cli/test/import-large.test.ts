/**
 * RFC-0063 §1 (#928): a site of more nodes than one batch has statements goes out with `cloudhal
 * export` and comes back, into an empty project, over newer work, and back again with `--revert`;
 * and an edit another process makes while `--replace` writes stops it instead of being lost.
 */
import path from "node:path";
import type { NodeRef, Page, Redirect } from "@cloudhal/core-contracts";
import { canonicalJson, exportSite, importSite, type NodeRow, nodeHash } from "@cloudhal/core-ts";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { describeExport, exportArchive } from "../src/commands/export.ts";
import { importArchive } from "../src/commands/import.ts";
import { revertImport } from "../src/commands/import-revert.ts";
import {
  copyProject,
  emptyProject,
  type Fixture,
  person,
  removeTempDirs,
  seedFixture,
  tempDir,
  withStore,
} from "./site-fixture.ts";

const EXTRA = 1500;
const AT = "2026-12-28T00:00:00.000Z";

let fx: Fixture;
let archive: string;

const nodesOf = (dir: string) =>
  withStore(dir, ({ sql }) =>
    sql.all<NodeRow>("SELECT * FROM nodes WHERE site_id = ? ORDER BY id", [fx.siteId]),
  );
const aboutOf = (dir: string) =>
  withStore(
    dir,
    async ({ store }) =>
      (await store.listPages(fx.siteId)).find((p) => p.path === "/about") as Page,
  );
const retitle = async (dir: string, title: string) => {
  const about = await aboutOf(dir);
  await withStore(dir, ({ store }) => store.updatePage({ ...about, title }));
};

async function redirectRow(siteId: string, i: number): Promise<NodeRow> {
  const node: Redirect = {
    id: `redir_large${String(i).padStart(6, "0")}`,
    schemaVersion: 1,
    siteId,
    rev: 1,
    from: `/old-${i}`,
    to: "/about",
    status: 301,
    match: "exact",
    reason: "manual",
    createdAt: AT,
    updatedAt: AT,
  };
  return {
    id: node.id,
    site_id: siteId,
    kind: "redirect",
    key: node.from,
    rev: 1,
    hash: await nodeHash(node),
    body: canonicalJson(node),
    created_at: AT,
    updated_at: AT,
  };
}

beforeAll(async () => {
  fx = await seedFixture("cloudhal-large-src-");
  await withStore(fx.projectDir, async (local) => {
    const bundle = await exportSite(local, fx.siteId);
    for (let i = 0; i < EXTRA; i++) bundle.nodes.push(await redirectRow(fx.siteId, i));
    await importSite(local, bundle, { mode: "replace", fieldTypes: local.store.fieldTypes });
    await local.store.createSnapshot(fx.siteId, { actor: person, reason: "manual" });
  });
  const out = path.join(await tempDir("cloudhal-large-archives-"), "large.cloudhal");
  const result = await exportArchive({ projectDir: fx.projectDir, out });
  archive = result.file;
  expect(result.manifest.counts.nodes).toBeGreaterThan(EXTRA);
  expect(describeExport(result, fx.projectDir).join("\n")).not.toContain("warning");
}, 60_000);
afterAll(removeTempDirs);
afterEach(() => vi.restoreAllMocks());

describe(`a site of more than ${EXTRA} nodes`, () => {
  it("comes back into an empty project as it was", async () => {
    const dir = await emptyProject(fx);
    await importArchive({ projectDir: dir, file: archive });
    expect(await nodesOf(dir)).toEqual(await nodesOf(fx.projectDir));
  }, 60_000);

  it("replaces newer work, and --revert brings that back", async () => {
    const dir = await copyProject(fx);
    await retitle(dir, "Edited here");
    const edited = await nodesOf(dir);
    const { replace } = await importArchive({ projectDir: dir, file: archive, replace: true });
    expect((await aboutOf(dir)).title).toBe((await aboutOf(fx.projectDir)).title);
    const before = await withStore(dir, async ({ store }) =>
      (await store.listSnapshots(fx.siteId, 20)).find(
        (s) => s.metadata?.["cloudhal.import.phase"] === "before",
      ),
    );
    expect(replace).toBeDefined();
    const back = await revertImport({ projectDir: dir, snapshotId: before?.id as string });
    expect(back.reverted?.nodes.inserted).toBe(edited.length);
    expect((await aboutOf(dir)).title).toBe("Edited here");
    expect((await nodesOf(dir)).map((n) => n.id)).toEqual(edited.map((n) => n.id));
  }, 60_000);

  it("a warning at export names an archive no import would take", async () => {
    const result = await exportArchive({ projectDir: fx.projectDir, out: `${archive}.again` });
    const { manifest } = result;
    const over = {
      ...result,
      manifest: { ...manifest, counts: { ...manifest.counts, nodes: 50_001 } },
    };
    expect(describeExport(over, fx.projectDir)).toContain(
      "warning: no import accepts this archive: it has 50001 nodes, and an import takes at most 50000",
    );
  }, 60_000);
});

describe("an edit another process makes while --replace or --revert writes", () => {
  /** Runs `edit` once, right before the `n`th batch of its kind is sent. */
  function during(starts: string, edit: () => Promise<void>) {
    const batch = BetterSqlite3Driver.prototype.batch;
    let done = false;
    vi.spyOn(BetterSqlite3Driver.prototype, "batch").mockImplementation(async function (
      this: BetterSqlite3Driver,
      statements: Parameters<BetterSqlite3Driver["batch"]>[0],
    ) {
      const mine = !done && statements.some((s) => s.sql.startsWith(starts));
      if (!mine) return batch.call(this, statements);
      done = true;
      // Before the node batch, or right after the `before` snapshot and so before the plan.
      if (starts.startsWith("DELETE")) await edit();
      const results = await batch.call(this, statements);
      if (!starts.startsWith("DELETE")) await edit();
      return results;
    });
  }

  it("stops the import: the edit stays, the message says what to do, a second run saves it", async () => {
    // After the plan, and between the `before` snapshot and the plan.
    for (const starts of ["DELETE FROM nodes WHERE site_id", "INSERT INTO snapshots"]) {
      const dir = await copyProject(fx);
      await retitle(dir, "Edited here");
      const about = await aboutOf(dir);
      during(starts, () => retitle(dir, "Edited meanwhile"));
      const error = (await importArchive({ projectDir: dir, file: archive, replace: true }).catch(
        (e: unknown) => e,
      )) as Error;
      vi.restoreAllMocks();
      const snapshots = () =>
        withStore(dir, async ({ store }) =>
          (await store.listSnapshots(fx.siteId, 20)).filter(
            (s) => s.metadata?.["cloudhal.import.phase"] === "before",
          ),
        );
      const [taken] = await snapshots();
      expect(error.message, starts).toBe(
        `cannot import ${archive}: site ${fx.siteId} changed while it was being imported: 1 node(s) were edited, created or deleted since the import was planned (${about.id}). None of its content was overwritten. Check the changes, then run it again (a replace then overwrites them); snapshot ${taken?.id} taken first holds the site as it was before that change`,
      );
      expect((await aboutOf(dir)).title).toBe("Edited meanwhile");

      await importArchive({ projectDir: dir, file: archive, replace: true });
      const saved = (await snapshots()).filter((s) => s.id !== taken?.id);
      expect(saved).toHaveLength(1);
      const kept = await withStore(dir, ({ store }) =>
        store.readSnapshotNode<Page>(
          saved[0]?.nodes.find((n) => n.id === about.id) as NodeRef,
          fx.siteId,
        ),
      );
      expect(kept?.title).toBe("Edited meanwhile");

      during("DELETE FROM nodes WHERE site_id", () => retitle(dir, "Again"));
      await expect(
        revertImport({ projectDir: dir, snapshotId: saved[0]?.id as string }),
      ).rejects.toThrow(
        /^cannot revert to snap_\w+: site .* changed while it was being imported: 1 /,
      );
      vi.restoreAllMocks();
      expect((await aboutOf(dir)).title).toBe("Again");
    }
  }, 120_000);
});
