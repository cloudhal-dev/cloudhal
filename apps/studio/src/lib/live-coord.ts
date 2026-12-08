/**
 * Phase B's coordination as Studio reads it (RFC-0058 §6, §6a.5, §8; phase B6): a room's claims
 * and work board applied from `welcome`, `claimDelta` and `workDelta`, the notices and refusals a
 * person is shown, the work board's summary and its moves. Pure: `live-client.ts` drives it and
 * the editor's live components draw it.
 */
import type {
  LiveActor,
  LiveClaim,
  LiveFrame,
  LiveIssue,
  LivePresence,
  LiveWorkItem,
} from "@cloudhal/core-contracts";

/** A room's claims and work items, by id. */
export interface CoordState {
  claims: Map<string, LiveClaim>;
  work: Map<string, LiveWorkItem>;
}

export const emptyCoord = (): CoordState => ({ claims: new Map(), work: new Map() });

const isClaim = (value: unknown): value is LiveClaim => {
  const c = value as LiveClaim | undefined;
  return (
    typeof c === "object" &&
    c !== null &&
    typeof c.id === "string" &&
    typeof c.actor?.id === "string" &&
    Array.isArray(c.scope)
  );
};

const isWorkItem = (value: unknown): value is LiveWorkItem => {
  const w = value as LiveWorkItem | undefined;
  return (
    typeof w === "object" &&
    w !== null &&
    typeof w.id === "string" &&
    typeof w.intent === "string" &&
    typeof w.state === "string"
  );
};

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * A `welcome` (everything anew), `claimDelta` or `workDelta` applied to `state` (new maps); nothing
 * for another kind. The caller checks the frame's `seq` against the last one it applied.
 */
export function applyCoord(state: CoordState, frame: LiveFrame): CoordState | undefined {
  if (frame.kind === "welcome") {
    return {
      claims: new Map(
        listOf(frame.claims)
          .filter(isClaim)
          .map((c) => [c.id, c]),
      ),
      work: new Map(
        listOf(frame.workItems)
          .filter(isWorkItem)
          .map((w) => [w.id, w]),
      ),
    };
  }
  if (frame.kind === "claimDelta") {
    const claims = new Map(state.claims);
    for (const id of listOf(frame.remove)) if (typeof id === "string") claims.delete(id);
    for (const c of listOf(frame.upsert)) if (isClaim(c)) claims.set(c.id, c);
    return { claims, work: state.work };
  }
  if (frame.kind === "workDelta") {
    const work = new Map(state.work);
    for (const id of listOf(frame.remove)) if (typeof id === "string") work.delete(id);
    for (const w of listOf(frame.upsert)) if (isWorkItem(w)) work.set(w.id, w);
    return { claims: state.claims, work };
  }
  return undefined;
}

/**
 * Phase B's notice codes a person is told about (the rest are agents': `preempted`,
 * `downgraded_to_proposal`, `save_refused`); phase A's are the connection's own.
 */
export const SHOWN_NOTICES = [
  "taken_over",
  "claim_expired",
  "claim_granted",
  "run_stopped",
] as const;
export type ShownNotice = (typeof SHOWN_NOTICES)[number];
const SHOWN: ReadonlySet<string> = new Set(SHOWN_NOTICES);

/** Something the room told this person: a notice, or a refusal of what they just did. */
export type LiveEvent =
  | { kind: "notice"; code: ShownNotice; claimId?: string; runId?: string; by?: LiveActor }
  | { kind: "rejected"; code: string; issues: LiveIssue[] };

/** The event a frame carries for the person, if any. */
export function eventOf(frame: LiveFrame): LiveEvent | undefined {
  if (frame.kind === "rejected") {
    const issues = listOf(frame.issues).filter(
      (i): i is LiveIssue => typeof (i as LiveIssue | undefined)?.code === "string",
    );
    return typeof frame.code === "string"
      ? { kind: "rejected", code: frame.code, issues }
      : undefined;
  }
  if (frame.kind !== "notice" || !SHOWN.has(frame.code)) return undefined;
  return {
    kind: "notice",
    code: frame.code as ShownNotice,
    ...(typeof frame.claimId === "string" ? { claimId: frame.claimId } : {}),
    ...(typeof frame.runId === "string" ? { runId: frame.runId } : {}),
    ...(frame.by && typeof frame.by.name === "string" ? { by: frame.by } : {}),
  };
}

/** The board in its order (ties by id, so the list stays put). */
export function boardOrder(items: readonly LiveWorkItem[]): LiveWorkItem[] {
  return [...items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** "12 of 40 sections done · 23 agents": cancelled items do not count. */
export function workSummary(
  items: readonly LiveWorkItem[],
  presence: readonly LivePresence[],
): { done: number; total: number; agents: number } {
  const counted = items.filter((i) => i.state !== "abandoned");
  const agents = new Set(presence.filter((p) => p.actor.kind === "agent").map((p) => p.actor.id));
  return {
    done: counted.filter((i) => i.state === "done").length,
    total: counted.length,
    agents: agents.size,
  };
}

/**
 * The `order` changes that move item `id` one place `up` or `down` among the open items (planned
 * or active): it takes its neighbour's place and the neighbour takes its. Empty at either end.
 */
export function moveChanges(
  items: readonly LiveWorkItem[],
  id: string,
  dir: "up" | "down",
): { id: string; order: number }[] {
  const open = boardOrder(items).filter((i) => i.state === "planned" || i.state === "active");
  const at = open.findIndex((i) => i.id === id);
  const other = open[dir === "up" ? at - 1 : at + 1];
  const item = open[at];
  if (!item || !other) return [];
  const [first, second] = dir === "up" ? [item, other] : [other, item];
  // `first` goes before `second`: it takes the lower order, and ties are broken by one.
  const low = Math.min(first.order, second.order);
  return [
    { id: first.id, order: low },
    { id: second.id, order: Math.max(first.order, second.order, low + 1) },
  ];
}

/** The claim working on an item, while it is active. */
export function holderOf(
  item: LiveWorkItem,
  claims: ReadonlyMap<string, LiveClaim>,
): LiveClaim | undefined {
  return item.claimId === undefined ? undefined : claims.get(item.claimId);
}
