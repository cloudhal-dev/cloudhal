/** Shared by the squash suites (RFC-0059 §4.4, #677): a site with the setting on and a clock. */
import type { Actor, Page, Site, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { seedStarterSite } from "./seed.ts";
import { runSquash, type SquashRunOptions } from "./squash/run.ts";
import type { SnapshotInput } from "./store/types.ts";
import { SiteGraphStore } from "./store.ts";
import { agedBlobs } from "./testing-gc.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

/** The installation: its driver and its blobs. */
export type Installation = Pick<SuiteContext, "sql" | "blobs">;

export const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
export const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** Every blob as old as it can be: the world's clock is not the one the blob store stamps with. */
const OLD = Object.assign(new Map<string, Date>(), { get: () => new Date(0) });

export type SnapshotRow = {
  id: string;
  body: string;
  root: string | null;
  tree: string | null;
  node_count: number | null;
  published: number | null;
  squashed_into: string | null;
};

export class SquashWorld {
  readonly ctx: Installation;
  readonly store: SiteGraphStore;
  now = Date.UTC(2026, 9, 7, 8, 0, 0);
  siteId = "";

  constructor(ctx: Installation) {
    this.ctx = ctx;
    this.store = this.over(ctx.sql());
  }

  /** The same installation through another driver (a racing one). */
  over(sql: SqlDriver): SiteGraphStore {
    return new SiteGraphStore({ sql, blobs: this.ctx.blobs(), now: () => new Date(this.now) });
  }

  static async make(ctx: Installation, slug: string, after = "P30D"): Promise<SquashWorld> {
    const w = new SquashWorld(ctx);
    w.siteId = (await seedStarterSite(w.store, { name: "Squash", slug })).id;
    await w.setting(after);
    return w;
  }

  async site(): Promise<Site> {
    return (await this.store.getSite(this.siteId)) as Site;
  }

  async setting(after: string | undefined): Promise<void> {
    const { history: _, ...rest } = await this.site();
    await this.store.updateSite(after ? { ...rest, history: { squash: { after } } } : rest, {
      history: "set",
    });
  }

  async page(): Promise<Page> {
    return (await this.store.listPages(this.siteId))[0] as Page;
  }

  /** A page edit and the snapshot its tool takes, a minute after the last one. */
  async edit(title: string, input: Partial<SnapshotInput> = {}): Promise<SnapshotV1> {
    this.now += MINUTE;
    await this.store.updatePage({ ...(await this.page()), title });
    return this.snapshot(input);
  }

  snapshot(input: Partial<SnapshotInput> = {}): Promise<SnapshotV1> {
    const actor = input.actor ?? robot;
    return this.store.createSnapshot(this.siteId, {
      actor,
      reason: "agentMutation",
      label: `update_page by ${actor.name}`,
      ...input,
    });
  }

  async edits(...titles: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const t of titles) ids.push((await this.edit(t)).id);
    return ids;
  }

  squash(o: Partial<SquashRunOptions> = {}) {
    return runSquash({
      sql: this.ctx.sql(),
      siteId: this.siteId,
      now: new Date(this.now),
      budget: GC_BUDGETS.paid,
      ...o,
    });
  }

  async row(id: string): Promise<SnapshotRow> {
    const row = await this.ctx
      .sql()
      .get<SnapshotRow>(
        "SELECT id, body, root, tree, node_count, published, squashed_into FROM snapshots WHERE id = ?",
        [id],
      );
    if (!row) throw new Error(`no snapshot ${id}`);
    return row;
  }

  /** What each of `ids` was folded into (null: it keeps its tree). */
  async into(...ids: string[]): Promise<(string | null)[]> {
    const out: (string | null)[] = [];
    for (const id of ids) {
      const row = await this.row(id);
      if ((row.tree === null) !== (row.squashed_into !== null))
        throw new Error(`${id}: its tree and squashedInto disagree`);
      out.push(row.squashed_into);
    }
    return out;
  }

  /** Whole passes of the sweep in `on`, `blobs` as old as they can be. */
  async sweep(): Promise<void> {
    this.now += 2 * DAY;
    for (let more = true; more; ) {
      const run = await runGc({
        sql: this.ctx.sql(),
        blobs: agedBlobs(this.ctx.blobs(), OLD),
        modes: parseGcModes("on"),
        budget: GC_BUDGETS.paid,
        siteId: this.siteId,
        now: new Date(this.now),
      });
      if (run.busy) throw new Error("the site is held");
      more = run.more;
    }
  }

  /** An import's hold ends (it is stamped with the machine's clock, not this world's). */
  async released(): Promise<void> {
    await this.ctx
      .sql()
      .run("UPDATE gc_state SET lease_token = NULL, lease_until = NULL WHERE site_id = ?", [
        this.siteId,
      ]);
  }
}

/** A folded session (`a` and `b` into `c`), then `live`, published, and a draft after it. */
export async function foldedSession(ctx: Installation, slug: string) {
  const w = await SquashWorld.make(ctx, slug);
  const [a, b, c] = (await w.edits("One", "Two", "Three")) as [string, string, string];
  w.now += 20 * MINUTE;
  const live = (await w.edit("Live")).id;
  await w.store.publish(await w.site(), live);
  const draft = (await w.edit("Draft")).id;
  w.now += 31 * DAY;
  await w.squash();
  const into = await w.into(a, b, c, live, draft);
  if (into.join() !== [c, c, null, null, null].join()) throw new Error(`folded ${into}`);
  return { w, a, b, c, live, draft };
}
