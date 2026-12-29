/**
 * The model's squash operations (RFC-0059 §4.4, #677): a person switches it on, agents work in
 * sessions, the job folds them, and people publish or roll back to snapshots by id, so a fold and
 * a pointer move meet in both orders.
 */
import { SnapshotSquashedError } from "../../src/errors.ts";
import { GC_BUDGETS, type GcBudget } from "../../src/gc/state.ts";
import { runSquash } from "../../src/squash/run.ts";
import { anyNode, edit, type Op } from "./ops-content.ts";
import { DAY, MINUTE, type Pair, person, robot, SECOND, type World } from "./world.ts";

const setting: Op = async (w, p, siteId) => {
  const { history: _, ...site } = await p.site(siteId);
  const after = w.chance(0.85) ? `P${w.int(1, 3)}D` : undefined;
  const next = after ? { ...site, history: { squash: { after } } } : site;
  await p.store.updateSite(next, { history: "set" });
  return after ?? "off";
};

/** The audit row of a call in the run `runId` that answered the snapshot `id`. */
const audited = (w: World, p: Pair, siteId: string, id: string, runId: string) =>
  p.io.sql.run(
    "INSERT INTO audit (at, actor_kind, actor_id, site_id, tool, decision, outcome, snapshot_id, run_id) VALUES (?, 'agent', ?, ?, 'update_page', 'allow', 'ok', ?, ?)",
    [w.date().toISOString(), robot.id, siteId, id, runId],
  );

/**
 * An agent at work: an edit and its snapshot, a few times within minutes. Now and then a person
 * saves in Studio in between, so the agent's next snapshot has two authors (#945); an agent in a
 * run may find that a snapshot holds another run's change too.
 */
const session: Op = async (w, p, siteId) => {
  const ids: string[] = [];
  const run = w.chance(0.4) ? `run_${w.word()}` : undefined;
  for (let i = w.int(2, 5); i > 0; i--) {
    if (w.chance(0.2)) await edit(w, p, siteId, undefined, p.store.as(person));
    if (!(await edit(w, p, siteId))) break;
    const input = { actor: robot, reason: "agentMutation" } as const;
    const { id } = await p.snap(siteId, input);
    ids.push(id);
    if (run) await audited(w, p, siteId, id, run);
    w.advance(w.int(5, 280) * SECOND);
    if (run && w.chance(0.2)) await audited(w, p, siteId, id, `run_${w.word()}`);
  }
  return ids.length > 0 ? ids.join(" ") : undefined;
};

/** Small enough that a pass takes several runs. */
const small = (w: World): GcBudget => ({
  objects: w.int(5, 40),
  ms: 60_000,
  statements: w.int(8, 24),
  roots: 24,
});

/** The job, as the cron runs it: to the end of its pass, or a few runs of it. */
export async function squash(w: World, p: Pair, siteId: string): Promise<string | undefined> {
  if (!(await p.site(siteId)).history?.squash) return undefined;
  let folded = 0;
  for (let i = w.chance(0.8) ? 400 : w.int(1, 3); i > 0; i--) {
    const r = await runSquash({
      sql: p.io.sql,
      siteId,
      now: w.date(),
      budget: w.chance(0.4) ? GC_BUDGETS.paid : small(w),
      ...(w.chance(0.3) ? { page: w.int(2, 9) } : {}),
    });
    if (r.busy) return `busy after ${folded}`;
    folded += r.folded;
    if (!r.more) break;
    if (w.chance(0.2)) w.advance(5 * MINUTE);
  }
  w.stats.folded += folded;
  return `${folded} folded`;
}

const later: Op = (w, p, siteId) => {
  if (w.chance(0.6)) w.advance(w.int(1, 4) * DAY);
  return squash(w, p, siteId);
};

/** The snapshot `id`, or where it was folded: only by the id its refusal named. */
export async function confirmed(
  id: string,
  go: (confirm?: { confirmSquashedInto: string }) => Promise<unknown>,
): Promise<string> {
  try {
    await go();
    return id;
  } catch (e) {
    if (!(e instanceof SnapshotSquashedError)) throw e;
    if (e.snapshotId !== id) throw new Error(`${id} refused for ${e.snapshotId}`);
    await go({ confirmSquashedInto: e.squashedInto });
    return e.squashedInto;
  }
}

/** Someone publishes a snapshot from the list, an agent's included. */
const publishOne: Op = async (w, p, siteId) => {
  const list = await p.store.snapshotRefs.headers(siteId, { limit: 40 });
  const recent = w.chance(0.5) ? list.slice(0, 6) : list;
  const pick = w.pick(recent.filter((s) => s.reason === "agentMutation"));
  if (!pick) return undefined;
  const id = pick.squashedInto && w.chance(0.8) ? pick.squashedInto : pick.id;
  await p.store.publish(await p.site(siteId), id);
  p.wasLive.add(id);
  return id;
};

/**
 * An agent's version goes live, a release pins the next one with it as the base, and production
 * moves on within the same session: the live version is in a snapshot of the agent's alone.
 */
const liveSession: Op = async (w, p, siteId) => {
  const at = await anyNode(w, p, siteId);
  if (!at) return undefined;
  const id = at.node.id;
  const goLive = async () => {
    await edit(w, p, siteId, id);
    const s = await p.snap(siteId, { actor: robot, reason: "agentMutation" });
    await p.store.publish(await p.site(siteId), s.id);
    p.wasLive.add(s.id);
    w.advance(w.int(5, 100) * SECOND);
    return s.id;
  };
  const first = await goLive();
  await edit(w, p, siteId, id);
  const when = { at: new Date(w.now + 2 * DAY).toISOString() };
  const { release } = await p.svc.create({ siteId, set: [id], remove: [], createdBy: robot, when });
  return `${first}, ${release.id} of ${id}, ${await goLive()}`;
};

/** Back to a snapshot that was folded: what is live then is its target. */
const backToFolded: Op = async (w, p, siteId) => {
  const site = await p.site(siteId);
  const folded = (await p.store.snapshotRefs.headers(siteId, { limit: 200 })).filter(
    (s) => s.squashedInto && s.squashedInto !== site.publishedSnapshotId,
  );
  const pick = w.pick(folded);
  if (!pick || !site.publishedSnapshotId) return undefined;
  const to = await confirmed(pick.id, (confirm) =>
    p.store.rollback(site, pick.id, person, confirm),
  );
  if (to !== pick.squashedInto) throw new Error(`rolled back to ${to}, not ${pick.squashedInto}`);
  const live = (await p.site(siteId)).publishedSnapshotId;
  if (live !== to) throw new Error(`${live} is live after a rollback to ${to}`);
  p.wasLive.add(to);
  return `${pick.id}, folded into ${to}`;
};

export const SQUASH_OPS: Record<string, { weight: number; run: Op }> = {
  squashSetting: { weight: 1.5, run: setting },
  session: { weight: 6, run: session },
  squash: { weight: 5, run: later },
  publishOne: { weight: 3, run: publishOne },
  liveSession: { weight: 2, run: liveSession },
  rollbackFolded: { weight: 1.5, run: backToFolded },
};
