/**
 * RFC-0059 §4.4 (#677): what readers do with a folded snapshot. Its header is served everywhere a
 * header is; anything that needs its nodes answers `snapshot_squashed` and names where they went;
 * a rollback goes there only when that id was confirmed. Copies: `test/squash-copy.test.ts`. Called by
 * `describeSiteGraphStore` (better-sqlite3, D1, Durable Object SQLite).
 */
import { describe, expect, it } from "vitest";
import { SnapshotSquashedError } from "./errors.ts";
import { nodeHistory } from "./node-history.ts";
import { foldedSession, person } from "./testing-squash-kit.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

export function squashReadersSuite(ctx: SuiteContext): void {
  describe("RFC-0059 §4.4 readers of a squashed snapshot", () => {
    const squashed = (slug: string) => foldedSession(ctx, slug);
    const refusal = (snapshotId: string, squashedInto: string) => ({
      code: "snapshot_squashed",
      details: { snapshotId, squashedInto },
    });

    it("lists and headers name where it went; anything that needs its nodes says so", async () => {
      const { w, a, b, c, live } = await squashed("readers");
      const refs = w.store.snapshotRefs;
      expect((await refs.headers(w.siteId)).map((h) => h.squashedInto)).toEqual([
        undefined,
        undefined,
        undefined,
        c,
        c,
      ]);
      expect((await refs.servedList(w.siteId)).map((s) => s.id)).toContain(a);
      expect(await refs.summary(a)).toMatchObject({ header: { squashedInto: c } });
      // The v1 list has no shape for it, so it leaves it out; the page is still full.
      expect((await w.store.listSnapshots(w.siteId, 3)).map((s) => s.id)).toHaveLength(3);
      expect((await w.store.listSnapshots(w.siteId)).map((s) => s.id)).not.toContain(a);

      const page = await w.page();
      // Started one at a time: a refusal nobody awaits yet is an unhandled one (D1, Durable Objects).
      for (const read of [
        () => w.store.getSnapshot(a),
        () => refs.refs(a),
        () => refs.refs(a, { kinds: ["page"] }),
        () => refs.ref(a, page.id),
        () => refs.page(a),
        () => refs.leaves(a),
        () => refs.many([live, a]),
        () => w.store.diffSnapshots(a, live),
        () => w.store.diffSnapshots(live, a),
        async () => w.store.publish(await w.site(), a),
      ]) {
        const e = await read().catch((x: unknown) => x);
        expect(e).toBeInstanceOf(SnapshotSquashedError);
        expect(e).toMatchObject(refusal(a, c));
      }
      expect(await w.store.diffSnapshots(c, live)).toMatchObject({ added: [], removed: [] });
      const { entries } = await nodeHistory(ctx.sql(), w.siteId, page.id);
      expect(entries.map((e) => e.snapshotId)).toContain(b);
    });

    it("a rollback to it goes to its target, and only when that id is confirmed", async () => {
      const { w, a, c, live } = await squashed("rollback");
      const back = async (options?: { confirmSquashedInto?: string }) =>
        w.store.rollback(await w.site(), a, person, options);
      await expect(back()).rejects.toMatchObject(refusal(a, c));
      await expect(back({ confirmSquashedInto: live })).rejects.toMatchObject(refusal(a, c));
      await expect(back({ confirmSquashedInto: a })).rejects.toMatchObject(refusal(a, c));
      expect((await w.site()).publishedSnapshotId).toBe(live);
      const done = await back({ confirmSquashedInto: c });
      expect(done.site.publishedSnapshotId).toBe(c);
      expect(done.snapshot).toMatchObject({ reason: "rollback", label: `rollback to ${c}` });
      // Now that target is what is live: there is nowhere to go.
      await expect(back({ confirmSquashedInto: c })).rejects.toThrow(/live already/);
      // A snapshot that has its nodes goes nowhere else, so confirming another id is refused.
      const plain = w.store.rollback(await w.site(), live, person, { confirmSquashedInto: c });
      await expect(plain).rejects.toThrow(/not folded into/);
    });
  });
}
