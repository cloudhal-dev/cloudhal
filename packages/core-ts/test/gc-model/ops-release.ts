/** The model's release operations (RFC-0008): pin, schedule, run, edit, cancel, fail, prune (#787). */
import type { Release } from "@cloudhal/core-contracts";
import { TICK_BUDGETS } from "@cloudhal/schedules";
import { type PersonApproval, runScheduledTick } from "../../src/releases.ts";
import { byId, edit, type Op, publishOf } from "./ops-content.ts";
import { DAY, HOUR, MINUTE, type Pair, person, robot, SECOND, type World } from "./world.ts";

const iso = (ms: number) => new Date(ms).toISOString();
const approval = (w: World): PersonApproval => ({
  kind: "person",
  by: { id: person.id, name: "Halil" },
  at: iso(w.now),
});

/** Remembers what a release names now: every version it pins stays readable until it is pruned. */
export function rememberRelease(p: Pair, r: Release): void {
  const known = p.pinned.get(r.id) ?? { siteId: r.siteId, hashes: new Set<string>() };
  // A re-pin replaces the items: what the release named before is no longer anyone's.
  known.hashes = new Set(
    r.items.flatMap((i) => [
      ...(i.kind === "set" ? [i.target.hash] : []),
      ...(i.base ? [i.base.hash] : []),
    ]),
  );
  p.pinned.set(r.id, known);
}

async function anyRelease(
  w: World,
  p: Pair,
  siteId: string,
  states: readonly Release["state"][],
): Promise<Release | undefined> {
  return w.pick(await p.svc.list(siteId, { states, limit: 200 }));
}

const nodesToPin = async (w: World, p: Pair, siteId: string): Promise<string[]> =>
  w.some(
    (await p.store.pendingChanges(siteId)).changed
      .map((c) => c.after)
      .concat((await p.store.pendingChanges(siteId)).added)
      .filter((n) => n.kind === "page" || n.kind === "contentEntry" || n.kind === "term")
      .map((n) => n.id),
    w.int(1, 3),
  );

/** What a person does before they plan a release: edits nobody took a snapshot of. */
const create: Op = async (w, p, siteId) => {
  for (let i = w.int(0, 2); i > 0; i--) await edit(w, p, siteId);
  const set = await nodesToPin(w, p, siteId);
  if (set.length === 0) return undefined;
  const site = await p.site(siteId);
  const live = site.publishedSnapshotId
    ? ((await p.store.snapshotRefs.refs(site.publishedSnapshotId, { kinds: ["contentEntry"] })) ??
      [])
    : [];
  const gone = w.chance(0.2) ? live.filter((n) => !set.includes(n.id)).slice(0, 1) : [];
  const { release } = await p.svc.create({
    siteId,
    set,
    remove: gone.map((n) => n.id),
    createdBy: w.chance(0.5) ? robot : person,
    when: { at: iso(w.now + w.int(10, 48 * 60) * MINUTE) },
  });
  // Half are scheduled at once, some wait for approval, the rest stay drafts.
  const roll = w.rand();
  if (roll < 0.5)
    await p.svc.schedule(siteId, release.id, { expectedRev: release.rev, approval: approval(w) });
  else if (roll < 0.65) await p.svc.schedule(siteId, release.id, { expectedRev: release.rev });
  return `${release.id} of ${release.items.map((i) => i.nodeId).join(" ")} (${roll < 0.5 ? "scheduled" : roll < 0.65 ? "waiting" : "draft"})`;
};

const schedule: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["draft", "awaiting_approval", "conflict"]);
  if (!r) return undefined;
  await p.svc.schedule(siteId, r.id, {
    expectedRev: r.rev,
    when: { at: iso(w.now + w.int(10, 48 * 60) * MINUTE) },
    approval: approval(w),
  });
  return `${r.id} (${r.state})`;
};

const move: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["scheduled"]);
  if (!r) return undefined;
  if (w.chance(0.5)) {
    await p.svc.unschedule(siteId, r.id, { expectedRev: r.rev });
    return `${r.id} unscheduled`;
  }
  await p.svc.move(siteId, r.id, {
    expectedRev: r.rev,
    when: { at: iso(w.now + w.int(10, 24 * 60) * MINUTE) },
    keepApproval: w.chance(0.5),
  });
  return r.id;
};

const cancel: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["draft", "awaiting_approval", "scheduled", "missed"]);
  if (!r) return undefined;
  await p.svc.cancel(siteId, r.id, { expectedRev: r.rev, by: person });
  return `${r.id} (${r.state})`;
};

/** The pinned node moves on, then the release follows it: the old target is no one's. */
const repin: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["draft", "conflict", "awaiting_approval"]);
  const item = r && w.pick(r.items.filter((i) => i.kind === "set"));
  if (!r || !item) return undefined;
  if (r.state !== "awaiting_approval" && (await byId(p, item.nodeId)))
    await edit(w, p, siteId, item.nodeId);
  const { release } = await p.svc.repin(siteId, r.id, { expectedRev: r.rev });
  return `${r.id} (${r.state}), ${release.items.length} items`;
};

const items: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["draft", "awaiting_approval"]);
  if (!r) return undefined;
  const item = w.pick(r.items);
  if (r.items.length > 1 && item && w.chance(0.6)) {
    await p.svc.removeItem(siteId, r.id, item.nodeId, { expectedRev: r.rev });
    return `${r.id} without ${item.nodeId}`;
  }
  const set = (await nodesToPin(w, p, siteId)).slice(0, 1);
  if (set.length === 0) return undefined;
  await p.svc.addItems(siteId, r.id, { set, expectedRev: r.rev });
  return `${r.id} with ${set[0]}`;
};

/**
 * Two edits pinned, then one taken out again: its body is stored, and only the working copy names
 * the version (no snapshot has it, so no history row does either).
 */
const changeOfMind: Op = async (w, p, siteId) => {
  for (let i = 0; i < 2; i++) await edit(w, p, siteId);
  const set = (await nodesToPin(w, p, siteId)).slice(0, 2);
  if (set.length < 2) return undefined;
  const when = { at: iso(w.now + DAY) };
  const { release } = await p.svc.create({ siteId, set, remove: [], createdBy: person, when });
  const out = set[0] as string;
  await p.svc.removeItem(siteId, release.id, out, { expectedRev: release.rev });
  return `${release.id} of ${set[1]}, without ${out}`;
};

/** "Edit and re-approve" a page or entry a release holds. */
const editHeld: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["awaiting_approval", "scheduled"]);
  const item = r && w.pick(r.items.filter((i) => i.kind === "set"));
  const at = item && (await byId(p, item.nodeId));
  if (!r || !at) return undefined;
  const input = w.chance(0.7) ? { approval: approval(w) } : {};
  const title = `Held ${w.word()}`;
  if (at.kind === "page") await p.svc.editHeldPage(siteId, r.id, { ...at.node, title }, input);
  else await p.svc.editHeldEntry(siteId, r.id, { ...at.node, title }, input);
  return `${at.node.id} in ${r.id}`;
};

const publishNow: Op = async (w, p, siteId) => {
  const r = await anyRelease(w, p, siteId, ["scheduled", "missed"]);
  if (!r) return undefined;
  const done = await p.svc.publishNow(siteId, r.id, {
    expectedRev: r.rev,
    by: { id: person.id, name: "Halil" },
  });
  return `${r.id}: ${done.release.state}`;
};

/** A run that answers with an error keeps its reason in the tick's log. */
async function runTick(w: World, p: Pair): Promise<string> {
  const lines: string[] = [];
  const report = await runScheduledTick({
    ...p.io,
    now: w.date(),
    trigger: "cron",
    wake: "minute",
    budget: TICK_BUDGETS.free,
    log: (l) => lines.push(l),
    graph: { now: w.date },
  });
  for (const l of lines) if (LOST.test(l)) throw new Error(`tick: ${l}`);
  return `${report.ran} ran, ${report.failed} failed`;
}

/** Words of an error that names a body or a tree record that is not there. */
export const LOST =
  /missing blob|no body stored|blob .* not found|node body .* not found|is missing/i;

/** Time goes on to the next scheduled release (or a little past it), and the cron runs. */
const tick: Op = async (w, p, siteId) => {
  const due = (await p.svc.list(siteId, { states: ["scheduled"], limit: 200 }))
    .flatMap((r) => (r.when?.kind === "at" ? [Date.parse(r.when.at)] : []))
    .sort((a, b) => a - b)[0];
  if (due === undefined) return undefined;
  // Now and then the cron was down: more than an hour late is `missed`.
  const late = w.chance(0.1) ? 2 * HOUR : 41 * SECOND;
  if (due + late > w.now) w.advance(due + late - w.now);
  return runTick(w, p);
};

/** The cron a few minutes on: retries, runs a crash left claimed, releases that became overdue. */
const lateTick: Op = async (w, p) => {
  w.advance(w.int(1, 30) * MINUTE);
  return runTick(w, p);
};

/**
 * A release that ends `failed`: it pins a new entry filed under a term that is live, and a person
 * rolls production back to before the term, so the run finds a dependency missing.
 */
const fail: Op = async (w, p, siteId) => {
  const category = await p.store.getTaxonomyByKey(siteId, "category");
  const { publishedSnapshotId: before, defaultLocale: locale } = await p.site(siteId);
  if (!category || !before) return undefined;
  const slug = w.word();
  const topic = await p.store.createTerm({
    siteId,
    taxonomyId: category.id,
    slug,
    status: "active",
    visibility: "public",
    labels: { [locale]: { name: slug } },
  });
  await publishOf(p, siteId);
  const entry = await p.store.createContentEntry({
    siteId,
    collection: "posts",
    slug: `${slug}-entry`,
    locale,
    status: "published",
    title: `Entry ${slug}`,
    body: { format: "markdown", value: slug },
    fields: {},
    tags: [],
    terms: { category: { ids: [topic.id], primary: topic.id } },
    author: person,
  });
  const { release } = await p.svc.create({
    siteId,
    set: [entry.id],
    createdBy: robot,
    when: { at: iso(w.now + 10 * MINUTE) },
  });
  await p.svc.schedule(siteId, release.id, { expectedRev: release.rev, approval: approval(w) });
  await p.store.rollback(await p.site(siteId), before, person);
  // The entry moves on: the release alone names the version it pinned, before and after it fails.
  w.advance(11 * MINUTE);
  await runTick(w, p);
  if (w.chance(0.7)) await edit(w, p, siteId, entry.id);
  return `${release.id}: ${(await p.svc.get(siteId, release.id)).release.state}`;
};

/** The schedules cleanup, 400 days on: finished releases go, and with them their items. */
const prune: Op = async (w, p, siteId) => {
  w.advance(401 * DAY);
  const { counts } = await p.svc.schedules.cleanupSite(siteId, w.date().toISOString());
  return `${counts["releases-deleted"]} releases`;
};

export const RELEASE_OPS: Record<string, { weight: number; run: Op }> = {
  releaseCreate: { weight: 10, run: create },
  releaseSchedule: { weight: 3, run: schedule },
  releaseMove: { weight: 2, run: move },
  releaseCancel: { weight: 2, run: cancel },
  releaseRepin: { weight: 5, run: repin },
  releaseItems: { weight: 3, run: items },
  releaseChangeOfMind: { weight: 2, run: changeOfMind },
  releaseEditHeld: { weight: 2, run: editHeld },
  releasePublishNow: { weight: 2, run: publishNow },
  tick: { weight: 5, run: tick },
  tickAgain: { weight: 1, run: lateTick },
  releaseFail: { weight: 1.5, run: fail },
  releasePrune: { weight: 1.5, run: prune },
};
