/**
 * RFC-0058 §8's presence in a live body, on the real room (phase D, #680): how long a person's
 * caret takes to reach the other people's tabs. `people` tabs join an article's room at `bodies`
 * with the hot paragraphs as their viewport and move their caret there 4–6 times a second (each
 * move a fresh `range`, so a viewer can tell which move it was sent); with `agents`, that many
 * agents rewrite the other paragraphs meanwhile (phase B's direct writers, `edit_body` through
 * the room), so carets travel beside steps, agents' presence and checkpoints.
 *
 * A viewer's sample is the time from a move's send to the first `presenceDelta` that shows it;
 * a move the room coalesced away (the viewer gets at most one batch every 100 ms) has no sample.
 * Reported, never judged: `presenceMs` p50/p95, the moves sent and seen, the agents' landings and
 * the driver's CPU. Judged by `verdict.ts`: every viewer ends seeing every other person's last
 * caret (`consistent`), and no errors.
 */
import { prng } from "../../../src/body-doc/gates/edits.ts";
import { type SwarmTarget, sleep } from "../phase-b/target.ts";
import { quantiles } from "../phase-c/target.ts";
import { cores, startWriters, tabActor, writerNumbers } from "./crowd.ts";
import { until } from "./scenario.ts";
import { seedBodies, swarmBodyTarget } from "./swarm-target.ts";
import type { GateFrame, PersonLink } from "./target.ts";

export interface BodyPresenceOptions {
  people: number;
  /** Agents writing the same body meanwhile (0: people only). */
  agents: number;
  hot: number;
  seconds: number;
  callEveryMs: number;
  seed?: number;
}

interface Tab {
  id: string;
  link?: PersonLink;
  welcomed: boolean;
  /** Per other person, the latest caret (`range.head`) this tab has seen. */
  seen: Map<string, number>;
}

type Entry = { actor?: { id?: string }; at?: { range?: { head?: number } } };

/** Every move's send time, per person by its `head`; the latest move per person. */
class Moves {
  readonly sentAt = new Map<string, Map<number, number>>();
  readonly latest = new Map<string, number>();
  readonly samples: number[] = [];
  sent = 0;

  move(id: string, head: number): void {
    const own = this.sentAt.get(id) ?? new Map<number, number>();
    own.set(head, performance.now());
    this.sentAt.set(id, own);
    this.latest.set(id, head);
    this.sent++;
  }

  /** A viewer's `presenceDelta`: a sample per move it shows for the first time. */
  seen(tab: Tab, f: GateFrame): void {
    for (const e of (f.upsert ?? []) as Entry[]) {
      const id = e.actor?.id;
      const head = e.at?.range?.head;
      if (!id || id === tab.id || head === undefined) continue;
      if (head <= (tab.seen.get(id) ?? 0)) continue;
      tab.seen.set(id, head);
      const at = this.sentAt.get(id)?.get(head);
      if (at !== undefined) this.samples.push(performance.now() - at);
    }
  }
}

/** Pairs (viewer, other person) where the viewer shows the other's last move. */
function consistent(tabs: readonly Tab[], moves: Moves): number {
  let n = 0;
  for (const v of tabs)
    for (const o of tabs) if (o !== v && v.seen.get(o.id) === (moves.latest.get(o.id) ?? 0)) n++;
  return n;
}

export async function bodyPresence(
  t: SwarmTarget,
  o: BodyPresenceOptions,
): Promise<Record<string, unknown>> {
  const seed = await seedBodies(t, o.agents + o.hot);
  const links = { errors: 0 };
  const gt = swarmBodyTarget(t, seed, links);
  const failures: string[] = [];
  const hot = seed.blocks.slice(-o.hot).map((b) => b.id);
  const viewport = { from: hot[0], to: hot.at(-1) };
  const moves = new Moves();
  const tabs: Tab[] = [];
  for (let i = 0; i < o.people; i++) {
    const actor = tabActor("presc", i + 1);
    const tab: Tab = { id: actor.id, welcomed: false, seen: new Map() };
    const link = await gt.join(actor, (f) => {
      if (f.kind === "welcome") tab.welcomed = true;
      else if (f.kind === "presenceDelta") moves.seen(tab, f);
    });
    link.send({ kind: "hello", lastSeq: 0 });
    tab.link = link;
    tabs.push(tab);
  }
  const progress = () => `${tabs.filter((x) => x.welcomed).length}|${moves.samples.length}`;
  const wait = async (label: string, done: () => boolean) => {
    if (!(await until(gt, done, progress))) failures.push(`stalled: ${label}`);
  };
  await wait("people's welcomes", () => tabs.every((x) => x.welcomed));

  const stop = performance.now() + o.seconds * 1_000;
  const writers = await startWriters(t, {
    seed,
    blocks: seed.blocks.slice(0, o.agents).map((b) => b.id),
    until: stop,
    callEveryMs: o.callEveryMs,
  });
  const began = performance.now();
  const cpu = process.cpuUsage();
  const moving = tabs.map(async (tab, i) => {
    const rand = prng((o.seed ?? 7) * 13 + i);
    for (let head = 1; performance.now() < stop; head++) {
      await sleep(170 + rand() * 80);
      const block = hot[Math.floor(rand() * hot.length)];
      moves.move(tab.id, head);
      tab.link?.send({
        kind: "presence",
        at: {
          siteId: seed.siteId,
          node: { kind: "entry", id: seed.entryId },
          field: "body",
          block,
          range: { anchor: head, head },
        },
        activity: "editing",
        viewport,
      });
    }
  });
  await Promise.all([...moving, ...writers.loops]);
  const elapsed = (performance.now() - began) / 1_000;
  const used = process.cpuUsage(cpu);
  const pairs = tabs.length * (tabs.length - 1);
  await wait("every last caret seen", () => consistent(tabs, moves) === pairs);
  const seen = consistent(tabs, moves);
  for (const tab of tabs) tab.link?.close();
  const agents = writerNumbers(writers.ledger);
  return {
    people: o.people,
    agents: o.agents,
    seconds: o.seconds,
    elapsedSeconds: Math.round(elapsed),
    moves: moves.sent,
    seen: moves.samples.length,
    presenceMs: quantiles(moves.samples),
    consistent: `${seen}/${pairs}`,
    agentWrites: agents,
    driverCores: cores(used, elapsed),
    errors: links.errors + agents.unanswered,
    failures: [...new Set(failures)].slice(0, 20),
    failureCount: failures.length,
  };
}
