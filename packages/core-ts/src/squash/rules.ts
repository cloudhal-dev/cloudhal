/**
 * Which snapshots the opt-in squash folds, and into what (RFC-0059 §4.4, #677). Pure: this module
 * judges what never changes on a snapshot (reason, label, metadata, actor, time); what may change
 * (a publish, an approval, a release) is checked in the fold's own UPDATE (`fold.ts`).
 *
 * - **Foldable** is a snapshot an agent's tool took by itself: `reason: "agentMutation"`, with the
 *   label the tool gave it (`<tool> by <actor>`, or a live room's closing one) and no metadata but
 *   the tool's own. Any other label is a name someone gave the snapshot, so it stays.
 * - **A group** is one author's snapshots with at most ten minutes between two of them (the live
 *   room's session segment), or one run's (`audit.run_id`), however long the run took. Its last
 *   one is the target. A snapshot that is not foldable (a person's, a publish, a labelled one)
 *   ends every open group, so a rollback never jumps over one.
 * - Snapshots folded already, and targets of earlier folds, are passed over: a target is never
 *   folded, so `squashedInto` is never a chain.
 * - **Who wrote what** (the amendment's A3, #945): one snapshot may carry changes of several
 *   authors, or be the answer to several runs. Folding it would leave no copy of the site between
 *   two people's work, so it is not foldable. One whose changes all have one author other than the
 *   actor that took it (a live room's) groups with that author's snapshots only.
 */
import type { Actor } from "@cloudhal/core-contracts";

/** The longest pause inside one session segment. */
export const SQUASH_GAP_MS = 10 * 60_000;
/** Snapshots one fold (one atomic batch) takes, its target included; a longer group is split. */
export const SQUASH_GROUP = 100;

/** What `autoSnapshot` and the live room write on a snapshot no one named. */
const ROOM_LABEL = "Live room: agents' session ended";
/** Metadata the tools record with an automatic snapshot; anything else keeps the snapshot. */
const TOOL_METADATA = new Set([
  "cloudhal.menu",
  "cloudhal.opId",
  "cloudhal.revert",
  "cloudhal.tool",
]);
const DAY_MS = 86_400_000;

/** `P30D` in milliseconds; undefined for anything the contract does not allow. */
export function squashAfterMs(after: string): number | undefined {
  if (after.length > 5 || !/^P[1-9][0-9]{0,2}D$/.test(after)) return undefined;
  return Number(after.slice(1, -1)) * DAY_MS;
}

/** A snapshot row as the squash reads it. */
export interface SquashRow {
  readonly id: string;
  readonly createdAt: string;
  readonly reason: string | null;
  readonly label: string | null;
  readonly actor: Actor | null;
  readonly metadata: Readonly<Record<string, string>> | null;
  /** The column: 0 written here and never live, 1 was live, null unknown. */
  readonly published: number | null;
  readonly hasTree: boolean;
  /** It carries `squashedInto`, or another one's `squashedInto` names it. */
  readonly settled: boolean;
  /**
   * Who its `node_history` rows name, as `kind id`: at most two are read, which is enough to tell
   * one from several. None for a snapshot older than the table or one that changed nothing. Rows
   * from before changes had authors name the snapshot's own actor.
   */
  readonly authors: readonly string[];
  /** The agent runs whose audit rows name it. */
  readonly runIds: readonly string[];
}

export interface SquashGroup {
  /** The last of the group: keeps its tree. */
  readonly target: string;
  /** The others, oldest first. */
  readonly members: readonly string[];
}

/** A group of one page, with the instant of its first snapshot. */
export interface SquashPageGroup extends SquashGroup {
  readonly from: string;
}

const isToolName = (s: string) => s.length <= 64 && /^[a-z]+(?:_[a-z]+)*$/.test(s);

/** Whether `label` is one a tool or a live room gave, not a person or an agent. */
export function isAutomaticLabel(label: string | null, actor: Actor): boolean {
  if (label === null) return true;
  if (label === ROOM_LABEL) return actor.kind === "system";
  const by = ` by ${actor.name ?? actor.id}`;
  return label.endsWith(by) && isToolName(label.slice(0, -by.length));
}

/** Whether nothing written on the snapshot itself keeps it. */
export function isFoldable(row: SquashRow): row is SquashRow & { actor: Actor } {
  return (
    row.reason === "agentMutation" &&
    row.published === 0 &&
    row.hasTree &&
    row.actor !== null &&
    isAutomaticLabel(row.label, row.actor) &&
    row.authors.length <= 1 &&
    row.runIds.length <= 1 &&
    Object.keys(row.metadata ?? {}).every((k) => TOOL_METADATA.has(k))
  );
}

/** Whose work the snapshot is: a group holds one run's, or one author's. */
function groupKey({ actor, authors, runIds }: SquashRow & { actor: Actor }): string {
  const taker = `${actor.kind} ${actor.id}`;
  const author = authors[0] ?? taker;
  const [run] = runIds;
  if (run === undefined) return `actor ${author}`;
  // A run's sub-agents take their own snapshots, so the taker does not matter; a stranger's does.
  return author === taker ? `run ${run}` : `run ${run} actor ${author}`;
}

interface Open {
  readonly from: string;
  readonly run: boolean;
  readonly ids: string[];
  last: number;
}

/**
 * The groups of `rows` (oldest first) that have something to fold, in the order they start: a run
 * that stops between two of them (`run.ts`) goes on from there.
 */
export function squashGroups(rows: readonly SquashRow[]): SquashPageGroup[] {
  const groups: Open[] = [];
  const open = new Map<string, Open>();
  for (const row of rows) {
    if (row.settled) continue;
    if (!isFoldable(row)) {
      open.clear();
      continue;
    }
    const at = Date.parse(row.createdAt);
    const key = groupKey(row);
    let g = open.get(key);
    if (!g || (!g.run && at - g.last > SQUASH_GAP_MS) || g.ids.length >= SQUASH_GROUP) {
      g = { from: row.createdAt, run: row.runIds.length > 0, ids: [], last: at };
      groups.push(g);
      open.set(key, g);
    }
    g.ids.push(row.id);
    g.last = at;
  }
  return groups.flatMap(({ from, ids }) => {
    const target = ids.at(-1);
    return target !== undefined && ids.length > 1
      ? [{ from, target, members: ids.slice(0, -1) }]
      : [];
  });
}
