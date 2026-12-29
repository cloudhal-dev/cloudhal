/**
 * Races of the body sweep's model (#787): writers and a sweep as processes of their own over one
 * installation, interleaved storage call by storage call in a seeded order. Half of them start
 * from the state the sweep's guards exist for: a working version whose body is stored, a day old,
 * and named by no snapshot or release, because the writer that stored it died before its batch.
 */
import type { Release } from "@cloudhal/core-contracts";
import { anyNode, byId, edit, type Op } from "./ops-content.ts";
import { RELEASE_OPS } from "./ops-release.ts";
import { sweep } from "./sweep.ts";
import {
  type Call,
  DAY,
  HOUR,
  type Pair,
  person,
  robot,
  SECOND,
  Tap,
  type World,
} from "./world.ts";

export interface Process {
  readonly name: string;
  run(hand: Pair): Promise<string>;
  /** Waits here, once, until every other process is done or waits at a point of its own. */
  readonly parkAt?: ((call: Call) => boolean) | undefined;
}

const turn = () => new Promise<void>((done) => setImmediate(done));

/** Runs `processes` at once, one storage call at a time; what each said. */
export async function interleave(
  w: World,
  p: Pair,
  processes: readonly Process[],
): Promise<string[]> {
  const waiting = processes.map((): (() => void)[] => []);
  const parked = new Set<number>();
  let left = processes.length;
  const said = processes.map(() => "");
  const all = processes.map(async (process, i) => {
    const tap = new Tap();
    let park = process.parkAt;
    const gate = (call: Call) =>
      new Promise<void>((go) => {
        if (park?.(call)) {
          park = undefined;
          parked.add(i);
        }
        waiting[i]?.push(go);
      });
    try {
      said[i] = await tap.during(gate, () => process.run(p.hand(tap)));
    } finally {
      left--;
    }
  });
  let at = 0;
  // Every call here ends in microtasks, so after one macrotask each process waits or is done.
  for (await turn(); left > 0; await turn()) {
    const ready = waiting.flatMap((q, i) => (q.length > 0 ? [i] : []));
    if (ready.length === 0) throw new Error("the race stalled: a call waits for a timer");
    let free = ready.filter((i) => !parked.has(i));
    if (free.length === 0) {
      free = [w.pick(ready) as number];
      parked.delete(free[0] as number);
    }
    // One process mostly goes on for a while: a guard's window is a whole pass of another.
    if (!free.includes(at) || w.chance(0.12)) at = w.pick(free) as number;
    if (w.chance(0.05)) w.advance(w.int(1, 10) * SECOND);
    waiting[at]?.shift()?.();
  }
  await Promise.all(all);
  return said.map((s, i) => `${processes[i]?.name}: ${s}`);
}

/** The writer dies at the batch that would name the bodies it stored. */
async function storedOnly(
  w: World,
  p: Pair,
  siteId: string,
  attempt: Attempt,
): Promise<string | undefined> {
  const at = await anyNode(w, p, siteId);
  if (!at) return undefined;
  await attempt("race", () => edit(w, p, siteId, at.node.id));
  // A release holds it: not this one.
  if ((await byId(p, at.node.id))?.node.rev === at.node.rev) return undefined;
  const tap = new Tap();
  const dies = async (call: Call) => {
    if (call.name === "batch" && call.detail.includes("INSERT INTO snapshots")) tap.crash();
  };
  const input = { actor: robot, reason: "agentMutation" } as const;
  await attempt("race", () =>
    tap.during(dies, async () => (await p.hand(tap).snap(siteId, input)).id),
  );
  w.advance(DAY + w.int(1, 10) * HOUR);
  return at.node.id;
}

/** What names the version it read: a snapshot, a publish or a new release. */
const namer = (w: World, siteId: string, id: string | undefined): Process["run"] => {
  const roll = w.rand();
  if (id && roll < 0.35)
    return async (p) => {
      const { release }: { release: Release } = await p.svc.create({
        siteId,
        set: [id],
        createdBy: robot,
        when: { at: new Date(w.now + 5 * HOUR).toISOString() },
      });
      return release.id;
    };
  const reason = roll < 0.6 ? "publish" : "manual";
  return async (p) =>
    reason === "publish"
      ? (await p.store.createSnapshot(siteId, { actor: person, reason })).id
      : (await p.snap(siteId, { actor: person, reason })).id;
};

/** Runs an operation; a refusal is what it said, and anything else a failure of the seed. */
export type Attempt = (name: string, run: () => Promise<string | undefined>) => Promise<string>;

export interface Raced {
  readonly said: readonly string[];
  /** The write that names a version, once more, alone, with that version the working copy again. */
  readonly again: () => Promise<string>;
}

/**
 * Puts the row of `id` back as it is now, whatever the mover makes of it: no public writer brings
 * back a version nothing names. The mover's version is named by nothing either, so its rev is free.
 * It comes back as an older build would write it, without a mark (RFC-0059, amendment A7).
 */
async function keepRow(p: Pair, id: string): Promise<() => Promise<unknown>> {
  type Row = Record<string, string | number | null>;
  const row = (await p.raw.sql.get<Row>("SELECT * FROM nodes WHERE id = ?", [id])) ?? {};
  row.marked = null;
  const set = Object.keys(row).map((column) => `${column} = ?`);
  return () =>
    p.raw.sql.run(`UPDATE nodes SET ${set.join(", ")} WHERE id = ?`, [...Object.values(row), id]);
}

/** One race. */
export async function race(w: World, p: Pair, siteId: string, attempt: Attempt): Promise<Raced> {
  const hot = w.chance(0.6) ? await storedOnly(w, p, siteId, attempt) : undefined;
  const back = hot ? await keepRow(p, hot) : undefined;
  const named = namer(w, siteId, hot);
  const op = w.pick(["releaseRepin", "releaseSchedule", "releasePublishNow"]) as string;
  const mover: Op = hot
    ? (_w, hand) => edit(w, hand, siteId, hot)
    : w.chance(0.5)
      ? (RELEASE_OPS[op] as { run: Op }).run
      : (_w, hand) => edit(w, hand, siteId);
  // The narrowest windows, drawn on purpose half the time: the writer about to commit, and the
  // sweep between finding a body dead and marking it `deleting`.
  const park = w.chance(0.5);
  const parkAt = (text: readonly string[]) =>
    park ? (c: Call) => c.name === "batch" && text.some((t) => c.detail.includes(t)) : undefined;
  w.stats.races++;
  const said = await interleave(w, p, [
    {
      name: "namer",
      run: (hand) => attempt("race", () => named(hand)),
      parkAt: parkAt(["INSERT INTO snapshots", "INSERT INTO release_items"]),
    },
    { name: "mover", run: (hand) => attempt("race", () => mover(w, hand, siteId)) },
    {
      name: "sweep",
      run: async (hand) => {
        const r = await sweep(w, hand, { siteId, runs: 400, raced: true });
        return r.busy ? "busy" : `${r.deleted} deleted`;
      },
      parkAt: parkAt(["SET state = 'deleting'"]),
    },
  ]);
  return {
    said: hot ? [`${hot} stored only`, ...said] : said,
    again: async () => {
      await back?.();
      return attempt("race", () => named(p));
    },
  };
}
