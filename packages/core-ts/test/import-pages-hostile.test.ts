/**
 * RFC-0063 §3 (#986): what a request of an import in pages must not get in. Each one is refused as
 * a whole: no row and no blob of it stays, on this site or on another.
 */
import type { Page } from "@cloudhal/core-contracts";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { canonicalJson, nodeHash, sha256Hex } from "../src/hash.ts";
import {
  type BodyRow,
  type ImportRequests,
  MAX_STAGED_NODES,
  type NodesUpload,
  type ObjectsUpload,
  type StagedNode,
} from "../src/import-pages/index.ts";
import { nodeBodyKey } from "../src/node-bodies.ts";
import { FIELDS_SUPPORTED } from "../src/references/definitions.ts";
import type { TreeRef } from "../src/snapshot-tree.ts";
import { SiteGraphStore } from "../src/store.ts";
import type { NodeRow, SnapshotTreeRow } from "../src/sync.ts";
import { nodeInserts } from "../src/sync-nodes.ts";
import type { StoreFactory } from "../src/testing.ts";
import { redirectRow } from "./export-pages-kit.ts";
import { copyOf, everything } from "./import-kit.ts";
import {
  type LocalStore,
  localStore,
  push,
  pushTarget,
  richSite,
  SMALL_PUSH,
} from "./import-pages-kit.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_hostile00001", name: "hostile" };
/** One request of each kind holds everything. */
const LARGE = { bytes: 1_000_000, rows: 200, refs: 2_000 };

/** What a push of the site sends to an empty target. */
interface Sent {
  bodies: BodyRow[];
  buckets: { hash: string; body: string }[];
  nodes: StagedNode[];
  project: NodesUpload["project"];
  snapshots: SnapshotTreeRow[];
}

async function sentBy(from: LocalStore, siteId: string): Promise<Sent> {
  const sent: Sent = { bodies: [], buckets: [], nodes: [], project: undefined, snapshots: [] };
  await push(from, await localStore(), siteId, {
    limits: LARGE,
    before: (call, args) => {
      const arg = args[1];
      if (call === "objects") {
        const o = arg as ObjectsUpload;
        sent.bodies.push(...(o.bodies ?? []));
        sent.buckets.push(...(o.buckets ?? []));
      }
      if (call === "nodes") {
        sent.nodes.push(...(arg as NodesUpload).nodes);
        sent.project ??= (arg as NodesUpload).project;
      }
      if (call === "snapshots") sent.snapshots.push(...(arg as SnapshotTreeRow[]));
    },
  });
  return copyOf(sent);
}

function hostileSuite(label: string, factory: StoreFactory): void {
  // On Miniflare's D1 the store is read twice a case.
  describe(`requests an import in pages refuses (#986): ${label}`, { timeout: 90_000 }, () => {
    let from: LocalStore;
    let to: LocalStore;
    let siteId: string;
    let otherId: string;
    let mine: Sent;
    let theirs: Sent;
    let imports: ImportRequests;
    let id: string;
    const reset = createTableReset();

    beforeEach(async () => {
      from = await localStore();
      const { sql, blobs } = await factory.create();
      const store = new SiteGraphStore({ sql, blobs, fieldTypes: FIELDS_SUPPORTED });
      await reset(sql, () => store.init());
      to = { sql, blobs, store };
      ({ siteId } = await richSite(from.store, "mine"));
      ({ siteId: otherId } = await richSite(from.store, "theirs"));
      for (const s of [siteId, otherId]) {
        await from.store.createSnapshot(s, { actor, reason: "manual" });
        const page = (await from.store.listPages(s))[0] as Page;
        await from.store.updatePage({ ...page, title: "Second" });
        await from.store.createSnapshot(s, { actor, reason: "manual" });
      }
      mine = await sentBy(from, siteId);
      theirs = await sentBy(from, otherId);
      // The other site is on the target, whole.
      await push(from, to, otherId, { limits: LARGE });
      const target = await pushTarget(to, siteId, { limits: LARGE });
      imports = target.imports;
      ({ id } = await imports.start("bootstrap"));
      // Its file, which the nodes name.
      const media = (await from.store.listAssets(siteId)).assets.map((a) => ({
        ...{ sha256: a.sha256, bytes: a.bytes, mediaType: a.mediaType },
      }));
      await target.sendMedia?.(media);
      await imports.objects(id, { media });
    });
    afterAll(() => factory.dispose?.());

    /** `run` fails with `why`, and every table and blob is as it was. */
    async function refused(run: () => Promise<unknown>, why: RegExp | object, what?: string) {
      const before = await everything(to);
      const error = await run().then(
        () => undefined,
        (e: unknown) => e as Error,
      );
      expect(error, what).toBeInstanceOf(Error);
      if (why instanceof RegExp) expect(error?.message, what).toMatch(why);
      else expect(error, what).toMatchObject(why);
      expect(await everything(to), what).toEqual(before);
    }
    const objects = (upload: unknown) => () => imports.objects(id, upload as ObjectsUpload);
    const nodes = (upload: unknown) => () => imports.nodes(id, upload as NodesUpload);
    const snapshots = (rows: unknown) => () => imports.snapshots(id, rows as SnapshotTreeRow[]);
    const page = (rows: StagedNode[]) => ({ total: rows.length, nodes: rows });

    it("a body: another site's, another node's, damaged, or one bad among good ones", async () => {
      // They come by hash, so the first two may be two versions of one page.
      const good = mine.bodies[0] as BodyRow;
      const second = mine.bodies.find((b) => b.id !== good.id) as BodyRow;
      const rest = mine.bodies.filter((b) => b !== good && b !== second);
      const foreign = theirs.bodies.find((b) => b.kind === "page") as BodyRow;
      const cases: [string, unknown, RegExp][] = [
        ["another site's", foreign, /is not the page/],
        ["other text", { ...second, body: good.body }, /does not match its content/],
        ["another node's", { ...second, id: good.id, kind: good.kind }, /./],
        ["another version", { ...second, rev: second.rev + 1 }, /./],
        ["not JSON", { ...second, body: "{" }, /./],
        ["no hash", { ...second, hash: "../../x" }, /bodies/],
        ["not a node", { ...second, kind: "organization" }, /bodies/],
      ];
      for (const [what, bad, why] of cases)
        for (const bodies of [[bad], [good, bad], [bad, ...rest]])
          await refused(objects({ bodies }), why, what);
      // The other site has this body under its own key; that is no body of this one.
      const { bodies } = await imports.missing(id, {
        bodies: [[foreign.id, foreign.kind, foreign.rev, foreign.hash, 1] as TreeRef],
      });
      expect(bodies).toEqual([foreign.hash]);
      expect(await to.blobs.head(nodeBodyKey(siteId, foreign.hash))).toBeFalsy();
    });

    it("a tree record: another site's, over bodies not checked, with other sizes or keys", async () => {
      const text = async (record: unknown) => {
        const body = canonicalJson(record);
        return { hash: await sha256Hex(body), body };
      };
      const [record] = mine.buckets as [{ hash: string; body: string }];
      // Nothing of the import's own bodies yet.
      await refused(objects({ buckets: [record] }), /has not checked/);
      await imports.objects(id, { bodies: mine.bodies });
      const { refs } = JSON.parse(record.body) as { refs: TreeRef[] };
      const [ref] = refs as [TreeRef];
      const other = mine.buckets
        .map((b) => (JSON.parse(b.body) as { refs: TreeRef[] }).refs[0] as TreeRef)
        .find((r) => r[0] !== ref[0]) as TreeRef;
      const swapped = (at: number, value: unknown) =>
        ref.map((v, i) => (i === at ? value : v)) as unknown as TreeRef;
      const cases: [string, unknown, RegExp][] = [
        ["another site's", theirs.buckets[0], /has not checked/],
        ["other bytes", await text({ v: 1, refs: [swapped(4, ref[4] + 1)] }), /has not checked/],
        ["another node", await text({ v: 1, refs: [swapped(0, `${ref[0]}x`)] }), /./],
        ["another rev", await text({ v: 1, refs: [swapped(2, ref[2] + 1)] }), /has not checked/],
        ["two keys in one", await text({ v: 1, refs: [ref, other] }), /./],
        ["no refs", await text({ v: 1, refs: [] }), /./],
        ["a split of one", await text({ v: 1, buckets: [["0000", record.hash, 1, 1, 1]] }), /./],
        ["other text", { hash: record.hash, body: `${record.body} ` }, /does not match/],
      ];
      for (const [what, bad, why] of cases)
        for (const buckets of [[bad], [record, bad]])
          await refused(objects({ buckets }), why, what);
      await imports.objects(id, { buckets: mine.buckets });
    });

    it("a snapshot: another site's, or a tree that is not what the site's records say", async () => {
      await imports.objects(id, { bodies: mine.bodies });
      const [first, last] = mine.snapshots as [SnapshotTreeRow, SnapshotTreeRow];
      await refused(snapshots([first]), /missing/, "no records");
      await imports.objects(id, { buckets: mine.buckets });
      /** `first` with another manifest, everything over it right. */
      const sealed = async (edit: (buckets: unknown[][]) => unknown[][]) => {
        const manifest = JSON.parse(first.tree as string) as { buckets: unknown[][] };
        const buckets = edit(manifest.buckets);
        const tree = canonicalJson({ ...manifest, buckets });
        const root = await sha256Hex(tree);
        const [count, bytes] = [2, 3].map((i) =>
          buckets.reduce((n, e) => n + (e[i] as number), 0),
        ) as [number, number];
        const header = JSON.parse(first.body) as { refs: object };
        const body = canonicalJson({ ...header, refs: { ...header.refs, root, count, bytes } });
        return { ...first, tree, root, body, node_count: count, body_bytes: bytes };
      };
      const at0 = (i: number, value: unknown) => (b: unknown[][]) =>
        b.map((e, n) => (n === 0 ? e.map((v, k) => (k === i ? value : v)) : e));
      const [their] = theirs.snapshots as [SnapshotTreeRow];
      const cases: [string, unknown, RegExp][] = [
        ["another site's", their, /columns do not match|site/],
        ["another site's as ours", { ...their, site_id: siteId }, /columns do not match/],
        ["a record nobody has", await sealed(at0(1, "0".repeat(64))), /is missing/],
        ["another key", await sealed((b) => at0(0, b[0]?.[0] === "00" ? "01" : "00")(b)), /./],
        ["another count", await sealed(at0(2, 7)), /./],
        ["other bytes", await sealed(at0(3, 1)), /./],
        ["one record twice", await sealed((b) => [b[0] as unknown[], ...b]), /./],
        ["another root", { ...first, root: last.root }, /does not match its root/],
        ["other columns", { ...first, node_count: 1 }, /counts other refs/],
        ["no tree", { ...first, tree: null, root: null }, /snapshots/],
      ];
      for (const [what, bad, why] of cases)
        for (const rows of [[bad], [bad, last]]) await refused(snapshots(rows), why, what);
      // An id another site has, with a body that says it is ours.
      const taken = canonicalJson({ ...JSON.parse(first.body), id: their.id });
      await refused(snapshots([{ ...first, id: their.id, body: taken }]), /./, "a taken id");
      await imports.snapshots(id, mine.snapshots);
    });

    it("nodes: another site's row, its id, a delete of its node, the site's own node", async () => {
      const [site, ...rest] = mine.nodes as [StagedNode, ...StagedNode[]];
      const foreign = theirs.nodes.find((n) => n.node?.kind === "page") as StagedNode;
      const row = rest.find((n) => n.node?.kind === "page")?.node as NodeRow;
      const at = (node: Partial<NodeRow>) => ({
        id: row.id,
        base: null,
        node: { ...row, ...node },
      });
      const body = canonicalJson({ ...JSON.parse(row.body), id: foreign.id });
      const stolen = { ...row, id: foreign.id, body, hash: await nodeHash(JSON.parse(body)) };
      const cases: [string, StagedNode, RegExp][] = [
        ["another site's", { ...foreign, base: null }, /./],
        ["another site's id", { id: foreign.id, base: null, node: stolen }, /./],
        ["another hash", at({ hash: "0".repeat(64) }), /./],
        ["other columns", at({ key: "/elsewhere" }), /./],
        ["a delete without a base", { id: row.id, base: null, node: null }, /no base/],
        ["a site of its own", { ...(theirs.nodes[0] as StagedNode), base: null }, /./],
      ];
      for (const [what, bad, why] of cases) await refused(nodes(page([site, bad])), why, what);
      await refused(nodes(page(rest.slice(0, 1))), /site's node goes first/);
      await refused(nodes({ total: 1, nodes: [site, site] }), /twice/);

      // A delete of the other site's node, with its hash: staged, and refused by the commit.
      await imports.nodes(id, {
        total: 2,
        nodes: [site, { id: foreign.id, base: foreign.node?.hash as string, node: null }],
      });
      await refused(() => imports.commit(id, { nodes: 2 }), {
        code: "site_changed",
        details: { nodes: [foreign.id] },
      });
      expect(await to.store.getPage(foreign.id)).toBeDefined();
    });

    it("an import that is not this site's, and one that never was", async () => {
      const { imports: other } = await pushTarget(to, otherId);
      const { id: their } = await other.start("replace");
      for (const bad of [their, `imp_${"0".repeat(32)}`]) {
        const gone = { code: expect.stringMatching(/^import_(replaced|expired)$/) };
        await refused(() => imports.missing(bad, {}), gone);
        await refused(() => imports.objects(bad, { bodies: mine.bodies }), gone);
        await refused(() => imports.nodes(bad, page(mine.nodes)), gone);
        await refused(() => imports.snapshots(bad, mine.snapshots), gone);
        await refused(() => imports.commit(bad, { nodes: 0 }), gone);
      }
      for (const bad of ["", "imp_1", `imp_${"0".repeat(32)}%`, "import:x"])
        await refused(() => imports.missing(bad, {}), /not an import id/);
    });

    it("more than 10,000 nodes, at the first page, whatever the push says", async () => {
      const [site, node] = mine.nodes as [StagedNode, StagedNode];
      const limit = { code: "too_large", message: expect.stringContaining("at most 10000") };
      await refused(nodes({ total: MAX_STAGED_NODES + 1, nodes: [site] }), limit);
      await imports.nodes(id, { total: 2, nodes: [site] });
      await to.sql.run(
        `INSERT INTO site_import_nodes (site_id, node_id, import_id, base_hash)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
SELECT ?, 'x' || i, ?, 'x' FROM n`,
        [MAX_STAGED_NODES - 1, siteId, id],
      );
      await refused(nodes({ total: 2, nodes: [node] }), limit);
      await refused(() => imports.commit(id, { nodes: MAX_STAGED_NODES + 1 }), limit);
    });

    it("a push of more is refused before it sends anything, naming the limit", async () => {
      const rows: NodeRow[] = [];
      for (let i = 0; i <= MAX_STAGED_NODES; i++) rows.push(await redirectRow(siteId, i));
      await from.sql.batch(nodeInserts(rows));
      const calls: string[] = [];
      await expect(
        push(from, to, siteId, { limits: LARGE, before: (c) => calls.push(c) }),
      ).rejects.toMatchObject({ code: "too_large", message: expect.stringContaining("10000") });
      expect(calls).toEqual([]);
    });

    it("the gates of a bundle: field types, block types, hosts, media, an existing site", async () => {
      const gated = async (server: object, run: (i: ImportRequests, id: string) => unknown) => {
        const target = await pushTarget(to, siteId, { limits: LARGE, server });
        const { id: at } = await target.imports.start("bootstrap");
        await refused(async () => run(target.imports, at), /not enabled|field/);
      };
      await gated({ fieldTypes: undefined }, (i, at) => i.nodes(at, page(mine.nodes)));
      await gated({ fieldTypes: undefined }, (i, at) => i.objects(at, { bodies: mine.bodies }));
      ({ id } = await imports.start("bootstrap"));
      const asset = mine.nodes.find((n) => n.node?.kind === "asset") as StagedNode;
      const site = mine.nodes[0] as StagedNode;
      await to.sql.run("DELETE FROM media_blobs WHERE site_id = ?", [siteId]);
      await to.blobs.delete(`media/${siteId}/${JSON.parse(asset.node?.body ?? "").sha256}`);
      await refused(nodes(page([site, asset])), /media|blob|file/i, "no media");
      await to.sql.run(
        "UPDATE site_hosts SET host = 'mine.example.com' WHERE host = 'theirs.example.com'",
      );
      await refused(nodes(page([site])), { code: "host_taken" });
      const existing = (await pushTarget(to, otherId, { limits: LARGE })).imports;
      const { id: at } = await existing.start("bootstrap");
      await refused(() => existing.nodes(at, page(theirs.nodes)), { name: "SyncConflictError" });
    });

    it("lists that are too long, and things that are no lists", async () => {
      const long = <T>(value: T, n: number) => Array.from({ length: n }, () => value);
      const ref = [mine.bodies[0]?.id, "page", 1, mine.bodies[0]?.hash, 1];
      for (const query of [
        { bodies: long(ref, 2_001) },
        { bodies: [ref, ref] },
        { bodies: "all" },
        { buckets: ["x"] },
        { snapshots: [{}] },
        { snapshots: ["a".repeat(300)] },
      ])
        await refused(
          () => imports.missing(id, query as never),
          /./,
          JSON.stringify(query).slice(0, 80),
        );
      await refused(objects({ bodies: long(mine.bodies[0], LARGE.rows + 1) }), /bodies/);
      await refused(objects({ buckets: {} }), /buckets/);
      await refused(nodes({ nodes: mine.nodes }), /total/);
      await refused(nodes({ total: 1, nodes: [null] }), /nodes/);
      await refused(nodes({ total: 1, nodes: [], project: { id: "x" } }), /./);
      await refused(nodes({ total: 1, nodes: [], purged: [{ sha256: "x" }] }), /takedowns/);
      await refused(snapshots(null), /snapshots/);
      for (const count of [-1, 1.5, "1", undefined])
        await refused(() => imports.commit(id, { nodes: count as number }), /nodes/);
      await refused(() => imports.start("all" as never), /mode/);
      expect(SMALL_PUSH.rows).toBeLessThan(LARGE.rows);
    });
  });
}

hostileSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => hostileSuite(D1_LABEL, d1Backend()));
