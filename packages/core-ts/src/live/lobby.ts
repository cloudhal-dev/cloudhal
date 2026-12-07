/**
 * A site's lobby (RFC-0058 §2): the coarse picture Studio's lists subscribe to. For each node with
 * presence, who is there and with what activity, plus the runs in progress, rebuilt from the
 * rooms' roll-ups. It holds no document detail: entries are located at node level.
 *
 * The runtime feeds it `apply` from the rooms, calls `flush` every 50 ms and wakes at `nextWake`
 * to drop nodes whose room stopped pushing. Pure and Worker-safe; `now` is injected.
 */
import type {
  LivePresence,
  LivePresenceDeltaFrame,
  LiveWelcomeFrame,
} from "@cloudhal/core-contracts";
import { DeltaQueue, keyOf } from "./deltas.ts";
import { LOBBY_NODE_TTL_MS } from "./limits.ts";
import { type NodeRollup, nodeLevel } from "./rollup.ts";
import type { LiveRun } from "./runs.ts";

export interface LobbyOptions {
  siteId: string;
  now: () => number;
}

interface NodeState {
  rollup: NodeRollup;
  /** Entries by actor id, as last sent. */
  entries: Map<string, { entry: LivePresence; json: string }>;
  refreshed: number;
}

const nodeKey = (node: NodeRollup["node"]): string => `${node.kind}:${node.id}`;

export class LobbyRollup {
  readonly #siteId: string;
  readonly #now: () => number;
  readonly #nodes = new Map<string, NodeState>();
  readonly #deltas = new DeltaQueue();

  constructor(options: LobbyOptions) {
    this.#siteId = options.siteId;
    this.#now = options.now;
  }

  get seq(): number {
    return this.#deltas.seq;
  }

  /** A room's roll-up. False (and ignored) when it names another site. */
  apply(rollup: NodeRollup): boolean {
    return this.#set(rollup, this.#now(), true);
  }

  /**
   * A roll-up the runtime saved before it lost its memory (a Durable Object woken from
   * hibernation), refreshed at `refreshed`. Nothing is sent: clients saw it already.
   */
  restore(rollup: NodeRollup, refreshed: number): boolean {
    return this.#set(rollup, refreshed, false);
  }

  /** Continues `seq` after a loss of memory, from the last one any connection was sent. */
  resume(seq: number): void {
    this.#deltas.resume(seq);
  }

  #set(rollup: NodeRollup, refreshed: number, send: boolean): boolean {
    if (rollup.siteId !== this.#siteId) return false;
    const key = nodeKey(rollup.node);
    const state = this.#nodes.get(key) ?? { rollup, entries: new Map(), refreshed: 0 };
    const next = new Map<string, { entry: LivePresence; json: string }>();
    for (const raw of rollup.presence) {
      if (raw.at.node.kind !== rollup.node.kind || raw.at.node.id !== rollup.node.id) continue;
      const entry = nodeLevel(raw);
      const json = JSON.stringify(entry);
      next.set(entry.actor.id, { entry, json });
      if (send && state.entries.get(entry.actor.id)?.json !== json) {
        this.#deltas.upsert(keyOf(entry), () => this.#current(key, entry.actor.id));
      }
    }
    for (const [actorId, old] of state.entries) {
      if (send && !next.has(actorId)) this.#deltas.remove(keyOf(old.entry));
    }
    if (next.size === 0) {
      this.#nodes.delete(key);
      return true;
    }
    state.rollup = rollup;
    state.entries = next;
    state.refreshed = refreshed;
    this.#nodes.set(key, state);
    return true;
  }

  /** Drops nodes whose room went quiet, and returns the batch to send. */
  flush(): LivePresenceDeltaFrame[] {
    const now = this.#now();
    for (const [key, state] of this.#nodes) {
      if (now - state.refreshed < LOBBY_NODE_TTL_MS) continue;
      for (const { entry } of state.entries.values()) this.#deltas.remove(keyOf(entry));
      this.#nodes.delete(key);
    }
    return this.#deltas.flush();
  }

  /** The `welcome` for a list subscribing: everyone present on the site, people first. */
  welcome(): LiveWelcomeFrame {
    return this.#deltas.welcome(this.presence());
  }

  /** Everyone present on the site, at node level, people first. */
  presence(): LivePresence[] {
    const all: LivePresence[] = [];
    for (const state of this.#nodes.values()) {
      for (const { entry } of state.entries.values()) all.push(entry);
    }
    return all.sort((a, b) => Number(a.actor.kind === "agent") - Number(b.actor.kind === "agent"));
  }

  /** Each node with presence: what the polling fallback (`GET …/live`) answers. */
  nodes(): NodeRollup[] {
    return [...this.#nodes.values()].map((state) => ({
      siteId: this.#siteId,
      node: { ...state.rollup.node },
      presence: [...state.entries.values()].map(({ entry }) => entry),
      runs: state.rollup.runs,
    }));
  }

  /** The runs in progress on the site, each once. */
  runs(): LiveRun[] {
    const runs = new Map<string, LiveRun>();
    for (const state of this.#nodes.values()) {
      for (const run of state.rollup.runs) if (!runs.has(run.runId)) runs.set(run.runId, run);
    }
    return [...runs.values()];
  }

  /** When the lobby should wake to drop a quiet node. */
  nextWake(): number | undefined {
    let next: number | undefined;
    for (const state of this.#nodes.values()) {
      const at = state.refreshed + LOBBY_NODE_TTL_MS;
      if (next === undefined || at < next) next = at;
    }
    return next;
  }

  #current(key: string, actorId: string): LivePresence | undefined {
    return this.#nodes.get(key)?.entries.get(actorId)?.entry;
  }
}
