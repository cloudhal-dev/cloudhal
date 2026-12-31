/**
 * RFC-0063 phase 3 (#980): `importSite` reads a bundle's tree records once each. It writes the rows
 * it wrote before (`import-oracle/`, which expands every snapshot), refuses what that refused, and
 * a record that passed under one snapshot excuses nothing in the next.
 */
import { createHash } from "node:crypto";
import type { ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, nodeHash, sha256Hex } from "../src/hash.ts";
import { globalBodyKey, nodeBodyKey } from "../src/node-bodies.ts";
import { FIELDS_SUPPORTED } from "../src/references/definitions.ts";
import { seedStarterSite } from "../src/seed.ts";
import { idKey, type TreeEntry, type TreeRef } from "../src/snapshot-tree.ts";
import {
  bundleAsV1,
  type CopySiteOptions,
  exportSite,
  importSite,
  manifestOf,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
  type SiteBundleV2,
  type SnapshotTreeRow,
} from "../src/sync.ts";
import { DAY, foldedSession } from "../src/testing-squash-kit.ts";
import { localStore, putBody, redirectRow } from "./export-pages-kit.ts";
import {
  asV1Row,
  copyOf,
  everything,
  historyRows,
  leavesOf,
  putRecord,
  sealed,
  withLeaves,
  withRefs,
} from "./import-kit.ts";
import { bundleAsV1 as bundleAsV1Before } from "./import-oracle/bundle-v1.ts";
import { importSiteBefore } from "./import-oracle/plan.ts";
import { asUntreedRows } from "./legacy-rows.ts";

type Store = Awaited<ReturnType<typeof localStore>>;
const actor = { kind: "agent" as const, id: "agt_import00001", name: "imports" };
const AT = "2026-12-30T12:00:00.000Z";
/** Rows were changed by hand: the next snapshot reads the whole site again. */
const MARK_ALL =
  "INSERT OR REPLACE INTO site_dirty (site_id, node_id, hash, at) VALUES (?, '*', 'x', '2027-01-01T00:00:00.000Z')";

const v2 = (from: Store, siteId: string) =>
  exportSite(from, siteId, { format: SITE_BUNDLE_FORMAT_V2 });

const outcome = (run: Promise<unknown>) =>
  run.then(
    (result) => ({ result }),
    (e: Error & { code?: string }) => ({ refused: e.message, code: e.code }),
  );

interface Target {
  readonly prepare?: ((to: Store) => Promise<unknown>) | undefined;
  readonly options?: CopySiteOptions | undefined;
}

/** Imports `bundle` both ways into two equal targets; both must end the same. Returns the new one. */
async function same(bundle: SiteBundle, { prepare, options = {} }: Target = {}) {
  const [before, now] = [await localStore(), await localStore()];
  for (const to of [before, now]) await prepare?.(to);
  const fieldTypes = now.store.fieldTypes;
  const want = await outcome(importSiteBefore(before, copyOf(bundle), { fieldTypes, ...options }));
  const got = await outcome(importSite(now, copyOf(bundle), { fieldTypes, ...options }));
  expect(got).toEqual(want);
  expect(await everything(now)).toEqual(await everything(before));
  return { to: now, got };
}

/** A site with six snapshots: edits, a page that comes and goes, a new entry version each time. */
async function site(from: Store, edits = 6) {
  const made = await seedStarterSite(from.store, { name: "Import", slug: "import" });
  let entry = (await from.store.listContentEntries(made.id))[0] as ContentEntry;
  const ids: string[] = [];
  let extra: Page | undefined;
  for (let i = 0; i < edits; i++) {
    vi.setSystemTime(Date.parse(AT) + i * 60_000);
    const page = (await from.store.listPages(made.id)).find((p) => p.path === "/about") as Page;
    if (i % 2) entry = await from.store.updateContentEntry({ ...entry, title: `Entry ${i}` });
    else await from.store.updatePage({ ...page, title: `Page ${i}` });
    if (i === 1) {
      const { id: _, rev: __, createdAt: ___, updatedAt: ____, ...rest } = page;
      const now = (await from.store.getSite(made.id)) as Site;
      extra = (await from.store.createPage(now, { ...rest, path: "/extra", title: "Extra" })).page;
    }
    if (i === 4 && extra)
      await from.store.deletePage((await from.store.getSite(made.id)) as Site, extra);
    ids.push((await from.store.createSnapshot(made.id, { actor, reason: "agentMutation" })).id);
  }
  return { siteId: made.id, ids };
}

/** `bundle` with the snapshots `ids`, and the bodies they name. */
function only(bundle: SiteBundleV2, ids: readonly string[]): SiteBundleV2 {
  const named = new Set(
    ids.flatMap((id) => leavesOf(bundle, id).flatMap((l) => l.refs.map((r) => r[3]))),
  );
  return {
    ...bundle,
    snapshots: bundle.snapshots.filter((s) => ids.includes(s.id)),
    blobs: Object.fromEntries(Object.entries(bundle.blobs).filter(([hash]) => named.has(hash))),
  };
}

let from: Store;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(AT) });
  from = await localStore();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("importSite by tree record writes what it wrote before", () => {
  it("in both formats, and again, and over other content", async () => {
    const { siteId, ids } = await site(from);
    for (const bundle of [await exportSite(from, siteId), await v2(from, siteId)]) {
      const { to, got } = await same(bundle);
      expect(got).toMatchObject({ result: { snapshots: ids.length } });
      expect(await historyRows(to.sql, siteId)).toEqual(await historyRows(from.sql, siteId));
      const held = { prepare: (t: Store) => importSite(t, bundle) };
      expect((await same(bundle, held)).got).toMatchObject({ result: { snapshots: 0 } });
    }
    const half = await v2(from, siteId);
    const page = (await from.store.listPages(siteId))[0] as Page;
    await from.store.updatePage({ ...page, title: "Later" });
    await from.store.createSnapshot(siteId, { actor, reason: "manual" });
    const full = await v2(from, siteId);
    const prepare = (t: Store) => importSite(t, half);
    expect((await same(full, { prepare })).got).toHaveProperty("refused");
    const { got } = await same(full, { prepare, options: { mode: "replace" } });
    expect(got).toMatchObject({ result: { snapshots: 1 } });
  });

  it("with rows without a tree among the others, and records written in another way", async () => {
    const { siteId, ids } = await site(from);
    const bundle = await v2(from, siteId);
    const [a, b, c, d] = ids as [string, string, string, string];
    for (const plain of [[a], [b], [b, c], [a, d], ids]) await same(plain.reduce(asV1Row, bundle));
    // The text of a record is what its hash names; the store keeps the canonical one.
    const loose = copyOf(bundle);
    const row = loose.snapshots[2] as SnapshotTreeRow;
    const entries = manifestOf(row.tree as string).buckets.map((e) => [...e]) as TreeEntry[];
    const [key, old, count, bytes] = entries[3] as TreeEntry;
    const record = JSON.parse(loose.buckets[old] as string) as object;
    const hash = await putRecord(loose, JSON.stringify({ why: "extra", ...record }, null, 1));
    entries[3] = [key, hash, count, bytes, 1];
    await sealed(loose, c, entries);
    const { to } = await same(loose);
    expect(await to.sql.get("SELECT 1 FROM snapshot_buckets WHERE hash = ?", [hash])).toBe(
      undefined,
    );
  });

  it("with bodies whose size here is not what the records say", async () => {
    const { siteId, ids } = await site(from);
    const bundle = await v2(from, siteId);
    // As a store from before bodies were canonical has them: its pages.
    const spaced = Object.entries(bundle.blobs).map(([hash, text]) => {
      const node = JSON.parse(text) as { id: string };
      return [hash, node.id.startsWith("page_") ? JSON.stringify(node, null, 2) : text];
    });
    const { to } = await same({ ...bundle, blobs: Object.fromEntries(spaced) });
    const root = (s: Store) =>
      s.sql.get("SELECT root, body_bytes FROM snapshots WHERE id = ?", [ids[0] as string]);
    expect(await root(to)).not.toEqual(await root(from));
    await same(asV1Row({ ...bundle, blobs: Object.fromEntries(spaced) }, ids[2] as string));
  });

  it("when the target holds the bodies, or only their old global copies", async () => {
    const { siteId } = await site(from);
    const bundle = await v2(from, siteId);
    const left = { ...bundle, blobs: {} };
    for (const keyOf of [(h: string) => nodeBodyKey(siteId, h), globalBodyKey]) {
      const prepare = async (to: Store) => {
        for (const [hash, text] of Object.entries(bundle.blobs))
          await to.blobs.put(keyOf(hash), new TextEncoder().encode(text));
      };
      expect((await same(left, { prepare })).got).toHaveProperty("result");
      expect((await same(bundle, { prepare })).got).toHaveProperty("result");
    }
    expect((await same(left)).got).toHaveProperty("refused");
  });

  it("reads no body that the target's history has as the same node", async () => {
    const { siteId, ids } = await site(from);
    const bundle = await v2(from, siteId);
    const to = await localStore();
    await importSite(to, only(bundle, ids.slice(0, 3)));
    const get = vi.spyOn(to.blobs, "get");
    const read = () => get.mock.calls.filter(([key]) => key.startsWith("nodes/")).length;
    const later = { mode: "replace", fieldTypes: FIELDS_SUPPORTED } as const;
    await importSite(to, only(bundle, ids.slice(3)), later);
    expect(read()).toBe(0);
    // Bodies of an import that broke off before its first row: each is read once.
    const cut = await localStore();
    for (const [hash, text] of Object.entries(bundle.blobs))
      await cut.blobs.put(nodeBodyKey(siteId, hash), new TextEncoder().encode(text));
    const again = vi.spyOn(cut.blobs, "get");
    await importSite(cut, bundle, { fieldTypes: FIELDS_SUPPORTED });
    const keys = again.mock.calls.map(([key]) => key).filter((key) => key.startsWith("nodes/"));
    expect(keys.sort()).toEqual(
      Object.keys(bundle.blobs)
        .map((h) => nodeBodyKey(siteId, h))
        .sort(),
    );
  });

  it("node_history when the parent is the target's, folded, older than trees, or nowhere", async () => {
    const { siteId, ids } = await site(from);
    const bundle = await v2(from, siteId);
    const [a, b, c, d] = ids as [string, string, string, string];
    const last = bundle.snapshots.at(-1)?.id as string;
    const early = only(bundle, [a, b, c]);
    const late = only(bundle, [d, ...ids.slice(4)]);
    const rowsOf = async (to: Store, id: string) =>
      (await historyRows(to.sql, siteId)).filter((r) => r.startsWith(id)).length;
    for (const next of [late, late.snapshots.map((s) => s.id).reduce(asV1Row, late)]) {
      const run = (more?: (to: Store) => Promise<unknown>) =>
        same(next, {
          prepare: async (to) => {
            await importSite(to, early);
            await more?.(to);
          },
        });
      expect(await rowsOf((await run()).to, d)).toBeGreaterThan(0);
      const legacy = await run((to) => asUntreedRows(to.store, to.sql, [c]));
      expect(await rowsOf(legacy.to, d)).toBeGreaterThan(0);
      const folded = await run((to) =>
        to.sql.run(
          "UPDATE snapshots SET root = NULL, tree = NULL, body = json_set(body, '$.squashedInto', ?) WHERE id = ?",
          [b, c],
        ),
      );
      expect(await rowsOf(folded.to, d)).toBe(0);
      const { to } = await same(next);
      expect(await rowsOf(to, d)).toBe(0);
      expect(await rowsOf(to, last)).toBeGreaterThan(0);
    }
    // The bundle's copy of a parent the target also has, with a tree and without.
    for (const again of [bundle, asV1Row(bundle, c)])
      await same(again, { prepare: (to) => importSite(to, early) });
  });

  it("after a squash, and when it brings a folded snapshot back", async () => {
    const { w, a, b } = await foldedSession(
      { sql: () => from.sql, blobs: () => from.blobs },
      "import",
    );
    vi.setSystemTime(w.now + DAY);
    for (const format of ["cloudhal.site-bundle@1", "cloudhal.site-bundle@2"] as const) {
      const bundle = await exportSite(from, w.siteId, { format });
      expect(bundle.snapshots.map((s) => s.id)).not.toContain(a);
      await same(bundle);
      const prepare = async (to: Store) => {
        await importSite(to, bundle);
        // Folded there, and published here.
        await to.sql.run(
          "UPDATE snapshots SET root = NULL, tree = NULL, body = json_set(body, '$.squashedInto', ?) WHERE id = ?",
          [b, bundle.snapshots[0]?.id as string],
        );
      };
      const nodes = await Promise.all(
        bundle.nodes.map(async (n) => {
          if (n.kind !== "site") return n;
          const node = { ...(JSON.parse(n.body) as Site), rev: n.rev + 1 };
          node.publishedSnapshotId = bundle.snapshots[0]?.id as string;
          return { ...n, rev: node.rev, body: canonicalJson(node), hash: await nodeHash(node) };
        }),
      );
      const { to, got } = await same({ ...bundle, nodes } as SiteBundle, {
        prepare,
        options: { mode: "replace" },
      });
      expect(got).toHaveProperty("result");
      expect(
        await to.sql.get("SELECT published FROM snapshots WHERE root IS NOT NULL AND id = ?", [
          bundle.snapshots[0]?.id as string,
        ]),
      ).toEqual({ published: 1 });
    }
  });

  it("with a bucket that is split, changes, and is one again", { timeout: 120_000 }, async () => {
    const { siteId } = await site(from, 1);
    const bundle = await v2(from, siteId);
    const inBucket = (id: string) => createHash("sha256").update(id).digest("hex").startsWith("7a");
    // Redirects whose ids all fall in one bucket: 4,097 nodes split it. The site's own ids are
    // random, so now and then one of them is in there too.
    const theirs = bundle.nodes.filter((n) => inBucket(n.id)).length;
    const own: number[] = [];
    for (let i = 0; own.length < 4_097 - theirs; i++)
      if (inBucket(`redir_page${String(i).padStart(8, "0")}`)) own.push(i);
    for (const i of own) bundle.nodes.push(await redirectRow(siteId, i));
    await importSite(from, bundle, { mode: "replace" });
    const snapshot = () => from.store.createSnapshot(siteId, { actor, reason: "manual" });
    await snapshot();
    const edited = await redirectRow(siteId, own[7] as number, { rev: 2 });
    await from.sql.run("UPDATE nodes SET rev = 2, hash = ?, body = ? WHERE id = ?", [
      edited.hash,
      edited.body,
      edited.id,
    ]);
    await putBody(from.blobs, edited);
    await from.sql.run(MARK_ALL, [siteId]);
    await snapshot();
    const gone = await redirectRow(siteId, own[9] as number);
    await from.sql.run("DELETE FROM nodes WHERE id = ?", [gone.id]);
    await from.sql.run(MARK_ALL, [siteId]);
    await snapshot();
    const split = await v2(from, siteId);
    const depths = split.snapshots.map((s) =>
      Math.max(...manifestOf(s.tree as string).buckets.map((e) => e[4])),
    );
    expect(depths).toEqual([1, 2, 2, 1]);
    const { to } = await same(split);
    expect(await historyRows(to.sql, siteId)).toEqual(await historyRows(from.sql, siteId));
    const third = split.snapshots[2]?.id as string;
    await same(asV1Row(split, split.snapshots[3]?.id as string));
    // A split bucket of the right refs in the wrong places, after one that is right.
    const bad = copyOf(split);
    const entries = manifestOf(bad.snapshots[2]?.tree as string).buckets.map((e) => [...e]);
    const at = entries.findIndex((e) => e[4] === 2);
    const sub = JSON.parse(bad.buckets[entries[at]?.[1] as string] as string) as {
      buckets: TreeEntry[];
    };
    const [x, y] = sub.buckets as [TreeEntry, TreeEntry];
    sub.buckets.splice(
      0,
      2,
      [x[0], ...(y.slice(1) as [string, number, number, 1])],
      [y[0], ...(x.slice(1) as [string, number, number, 1])],
    );
    (entries[at] as unknown[])[1] = await putRecord(bad, canonicalJson({ v: 1, ...sub }));
    await sealed(bad, third, entries as unknown as TreeEntry[]);
    await expect(importSite(await localStore(), bad)).rejects.toThrow(
      `snapshot ${third}: its tree is not the one its nodes build`,
    );
  });

  it("bundleAsV1 answers as before", async () => {
    const { siteId, ids } = await site(from);
    const bundle = asV1Row(await v2(from, siteId), ids[3] as string);
    expect(JSON.stringify(await bundleAsV1(bundle))).toBe(
      JSON.stringify(await bundleAsV1Before(bundle)),
    );
    const v1 = await exportSite(from, siteId);
    expect(await bundleAsV1(v1)).toBe(v1);
  });
});

describe("importSite by tree record refuses a bad snapshot after a good one", () => {
  let siteId: string;
  let bundle: SiteBundleV2;
  /** The snapshot made bad; every one before it is good and shares its records. */
  let bad: string;
  /** A page that is the same in the first snapshot and in `bad`, and one that is not. */
  let page: TreeRef;
  let other: TreeRef;

  beforeEach(async () => {
    const made = await site(from);
    siteId = made.siteId;
    bundle = await v2(from, siteId);
    bad = made.ids[3] as string;
    const refs = (id: string) => leavesOf(bundle, id).flatMap((l) => l.refs);
    const first = new Set(refs(made.ids[0] as string).map((r) => r[3]));
    const pages = refs(bad).filter((r) => r[1] === "page");
    page = pages.find((r) => first.has(r[3])) as TreeRef;
    other = pages.find((r) => !first.has(r[3])) as TreeRef;
  });

  const rowOf = (b: SiteBundleV2) => b.snapshots.find((s) => s.id === bad) as SnapshotTreeRow;
  const with_ = (edit: (b: SiteBundleV2, row: SnapshotTreeRow) => void) => {
    const out = copyOf(bundle);
    edit(out, rowOf(out));
    return out;
  };

  /** Refused with `message`, whatever the target holds, and nothing is written. */
  async function refused(
    crafted: SiteBundleV2,
    message: string | RegExp,
    o: { prepare?: (to: Store) => Promise<unknown>; before?: "accepted" | "refused" } = {},
  ) {
    const to = await localStore();
    await o.prepare?.(to);
    const held = await everything(to);
    await expect(importSite(to, copyOf(crafted), { mode: "replace" })).rejects.toThrow(message);
    expect(await everything(to)).toEqual(held);
    const then = await localStore();
    await o.prepare?.(then);
    const was = await outcome(importSiteBefore(then, copyOf(crafted), { mode: "replace" }));
    if (o.before === "accepted") expect(was).toHaveProperty("result");
    else expect(was).toMatchObject({ refused: expect.stringMatching(message) });
  }

  /** The record that only `bad` and the snapshots after it reach. */
  function ownRecord(): string {
    const at = bundle.snapshots.findIndex((s) => s.id === bad);
    const reached = (rows: readonly SnapshotTreeRow[]) =>
      new Set(rows.flatMap((r) => manifestOf(r.tree as string).buckets.map((e) => e[1])));
    const earlier = reached(bundle.snapshots.slice(0, at));
    return [...reached([bundle.snapshots[at] as SnapshotTreeRow])].find(
      (h) => !earlier.has(h),
    ) as string;
  }

  it("a record that was edited or is missing", async () => {
    const hash = ownRecord();
    const text = bundle.buckets[hash] as string;
    await refused(
      with_((b) => {
        b.buckets[hash] = text.replace(/,(\d+)\]/, ",1$1]");
      }),
      `snapshot tree record ${hash} does not match its content`,
    );
    await refused(
      with_((b) => {
        delete b.buckets[hash];
      }),
      `snapshot tree record ${hash} is missing`,
    );
  });

  it("a body that is nowhere, or another site's", async () => {
    const nowhere = "0".repeat(64);
    const lost = await withRefs(bundle, bad, (r) =>
      r === page || r[0] === page[0] ? [r[0], r[1], r[2], nowhere, r[4]] : r,
    );
    await refused(lost, `snapshot ${bad} references a missing blob ${nowhere}`);
    const theirs = { ...(JSON.parse(bundle.blobs[page[3]] as string) as Page) };
    theirs.siteId = "site_somebodyelse001";
    const [text, hash] = [canonicalJson(theirs), await nodeHash(theirs)];
    const pointed = await withRefs(bundle, bad, (r) =>
      r[0] === page[0] ? [r[0], r[1], r[2], hash, r[4]] : r,
    );
    const message = `blob ${hash} is not the page its snapshot ref names`;
    await refused({ ...pointed, blobs: { ...bundle.blobs, [hash]: text } }, message);
    // Under the old global key, which every site reads: the target has it, the site does not.
    const prepare = (to: Store) =>
      to.blobs.put(globalBodyKey(hash), new TextEncoder().encode(text));
    await refused(pointed, message, { prepare, before: "accepted" });
  });

  it("a root, count or bytes that are not its records'", async () => {
    const header = (row: SnapshotTreeRow, edit: object) => {
      const body = JSON.parse(row.body) as { refs: object };
      row.body = canonicalJson({ ...body, refs: { ...body.refs, ...edit } });
    };
    const first = bundle.snapshots[0] as SnapshotTreeRow;
    await refused(
      with_((_, row) => {
        row.root = first.root;
      }),
      `snapshot ${bad}: its tree does not match its root`,
    );
    await refused(
      with_((_, row) => header(row, { root: first.root })),
      `snapshot ${bad}: body is not the v2 header of its tree`,
    );
    const { node_count: count, body_bytes: bytes } = rowOf(bundle) as {
      node_count: number;
      body_bytes: number;
    };
    await refused(
      with_((_, row) => header(row, { count: count + 1 })),
      `snapshot ${bad}: its header counts other refs than its tree holds`,
    );
    const before = "accepted";
    await refused(
      with_((_, row) => header(row, { bytes: bytes + 1 })),
      `snapshot ${bad}: its header counts other bytes than its tree holds`,
      { before },
    );
    for (const edit of [{ node_count: count - 1 }, { body_bytes: null }])
      await refused(
        with_((_, row) => Object.assign(row, edit)),
        `snapshot ${bad}: its columns count other refs or bytes than its tree holds`,
        { before },
      );
    // One entry too many here and one too few there: the totals are right.
    for (const field of ["count", "bytes"] as const) {
      const leaves = leavesOf(bundle, bad);
      const value = (i: number) =>
        field === "count"
          ? (leaves[i]?.refs.length as number)
          : (leaves[i]?.refs.reduce((n, r) => n + r[4], 0) as number);
      Object.assign(leaves[0] as object, { [field]: value(0) + 1 });
      Object.assign(leaves[1] as object, { [field]: value(1) - 1 });
      await refused(
        await withLeaves(bundle, bad, leaves),
        `snapshot ${bad}: its tree counts other refs or bytes than its records hold`,
        { before },
      );
    }
  });

  it("good records in a tree that is not the one its nodes build", async () => {
    const message = `snapshot ${bad}: its tree is not the one its nodes build`;
    const leaves = leavesOf(bundle, bad);
    const [one, two, ...rest] = leaves as [(typeof leaves)[0], (typeof leaves)[0]];
    const both = [...one.refs, ...two.refs].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const free = ["00", "01", "02", "03", "04", "05", "06", "07", "08", "09"].find(
      (key) => !leaves.some((l) => l.key === key),
    ) as string;
    const trees = {
      "under another key": [{ ...one, key: two.key }, { ...two, key: one.key }, ...rest],
      "out of order": [two, one, ...rest],
      "one bucket for two": [{ key: one.key, refs: both }, ...rest],
      "refs out of order": [{ key: one.key, refs: [...both].reverse() }, ...rest],
      "an empty bucket": [...leaves, { key: free, refs: [] }].sort((a, b) =>
        a.key < b.key ? -1 : 1,
      ),
    };
    for (const [what, crafted] of Object.entries(trees))
      await refused(await withLeaves(bundle, bad, crafted), message, { before: "accepted" }).catch(
        (e: unknown) => {
          throw new Error(`${what}: ${(e as Error).message}`, { cause: e });
        },
      );
    // The same bucket twice.
    await refused(
      await withLeaves(bundle, bad, [one, one, two, ...rest]),
      `snapshot ${bad}: its header counts other refs than its tree holds`,
    );
    // Split with too few refs.
    const early = copyOf(bundle);
    const entries = manifestOf(rowOf(early).tree as string).buckets.map((e) => [...e]);
    const entry = entries[0] as unknown as TreeEntry;
    const ref = one.refs[0] as TreeRef;
    const child = [await idKey(ref[0]), ...entry.slice(1)];
    const hash = await putRecord(early, canonicalJson({ v: 1, buckets: [child] }));
    entries[0] = [entry[0], hash, entry[2], entry[3], 2];
    await sealed(early, bad, entries as unknown as TreeEntry[]);
    await refused(early, message, { before: "accepted" });
  });

  it("a ref that is not the node its body is", async () => {
    const edits: Record<string, (r: TreeRef) => TreeRef> = {
      page: (r) => [r[0], r[1], r[2] + 1, r[3], r[4]],
      term: (r) => [r[0], "term", r[2], r[3], r[4]],
    };
    for (const [kind, edit] of Object.entries(edits)) {
      const crafted = await withRefs(bundle, bad, (r) => (r[0] === page[0] ? edit(r) : r));
      await refused(crafted, new RegExp(`^blob ${page[3]} is not (the|a valid) ${kind}`));
      // The target holds the body: that the refs disagree is enough.
      const prepare = (to: Store) => importSite(to, only(bundle, [bundle.snapshots[0]?.id ?? ""]));
      await refused(crafted, `blob ${page[3]} is named as two different nodes`, {
        prepare,
        before: "accepted",
      });
    }
    // No good ref beside it: the target's history has the body as another node, so it is read.
    for (const edit of Object.values(edits)) {
      const crafted = await withRefs(bundle, bad, (r) => (r[0] === page[0] ? edit(r) : r));
      await refused(only(crafted, [bad]), new RegExp(`^blob ${page[3]} is not (the|a valid) `), {
        prepare: (to) => importSite(to, only(bundle, [bundle.snapshots[0]?.id ?? ""])),
        before: "accepted",
      });
    }
    // Another node's body: a record of an earlier snapshot names it for the page it is.
    const swapped = await withRefs(bundle, bad, (r) =>
      r[0] === page[0] ? [r[0], r[1], r[2], other[3], other[4]] : r,
    );
    await refused(swapped, `blob ${other[3]} is not the page its snapshot ref names`);
  });

  it("a header or a ref that breaks the contract", async () => {
    const header = (edit: object) =>
      with_((_, row) => {
        row.body = canonicalJson({ ...(JSON.parse(row.body) as object), ...edit });
      });
    const invalid = `snapshot ${bad}: not a valid snapshot`;
    await refused(header({ siteRev: "1" }), invalid);
    await refused(header({ reason: "because" }), invalid);
    const columns = `snapshot ${bad}: columns do not match its body`;
    await refused(header({ siteId: "site_somebodyelse001" }), columns);
    await refused(header({ id: bundle.snapshots[0]?.id }), columns);
    const kind = await withRefs(bundle, bad, (r) =>
      r[0] === page[0] ? [r[0], "nothing" as "page", r[2], r[3], r[4]] : r,
    );
    await refused(kind, invalid);
  });

  it("whatever is changed at random, nothing passes that was refused before", async () => {
    let seed = 980;
    const random = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * n);
    };
    const NEW =
      /its tree is not the one|counts? other (refs|bytes)|is named as two different nodes/;
    const seen = { passed: 0, refused: 0, stricter: 0 };
    for (let i = 0; i < 80; i++) {
      let crafted = copyOf(bundle);
      const row = crafted.snapshots[random(crafted.snapshots.length)] as SnapshotTreeRow;
      const leaves = leavesOf(crafted, row.id);
      const leaf = leaves[random(leaves.length)] as (typeof leaves)[0];
      const at = random(leaf.refs.length);
      const ref = [...(leaf.refs[at] as TreeRef)] as unknown[];
      const hashes = Object.keys(crafted.blobs);
      const edits: (() => void)[] = [
        () => (ref[0] = leaves[random(leaves.length)]?.refs[0]?.[0]),
        () => (ref[1] = ["page", "term", "site", "contentEntry"][random(4)]),
        () => (ref[2] = random(4)),
        () => (ref[3] = hashes[random(hashes.length)]),
        () => (ref[4] = random(10_000)),
        () => (leaf.key = random(256).toString(16).padStart(2, "0")),
        () => (leaf.count = random(4)),
        () => leaves.splice(random(leaves.length), 1),
        () => {},
      ];
      edits[random(edits.length)]?.();
      if (leaves.includes(leaf)) leaf.refs[at] = ref as unknown as TreeRef;
      crafted = await withLeaves(crafted, row.id, leaves);
      if (random(4) === 0) crafted = asV1Row(crafted, crafted.snapshots[random(6)]?.id as string);
      if (random(8) === 0) delete crafted.blobs[hashes[random(hashes.length)] as string];
      const [before, now] = [await localStore(), await localStore()];
      const want = await outcome(importSiteBefore(before, crafted));
      const got = await outcome(importSite(now, crafted));
      if ("refused" in got && NEW.test(got.refused) && !("refused" in want)) {
        seen.stricter++;
        continue;
      }
      if ("result" in want) {
        expect(got).toEqual(want);
        seen.passed++;
      } else {
        expect(got, JSON.stringify(want)).toHaveProperty("refused");
        seen.refused++;
      }
      expect(await everything(now)).toEqual(await everything(before));
    }
    // Every way out was taken.
    expect(Object.values(seen)).not.toContain(0);
  }, 120_000);

  it("the edits of these tests are the only thing refused: an untouched copy passes", async () => {
    const again = await withRefs(bundle, bad, (r) => r);
    expect(again).toEqual(bundle);
    expect(await sha256Hex(rowOf(again).tree as string)).toBe(rowOf(again).root);
    await same(again);
  });
});
