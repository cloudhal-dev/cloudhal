/**
 * Agents' `edit_body` on a body people edit live (RFC-0058 §4 "Agents", §6a.3, phase D4): the
 * call reaches the room as every room write does (`writeInRoom`: stopped runs, claims, fairness,
 * `slow_down`), and the room turns its operations into steps on its own document instead of
 * running the tool against the stored body.
 *
 * - **Planning** (`planAgentEdit`): the operations are read and expanded as `edit_body` reads them
 *   (`parseBodyOps`, `expandBlockOps` against the site's registry), then become minimal-range steps
 *   (`bodyOpSteps`), each `ifHash` checked against the room's current block hashes (`agentBlocks`:
 *   a stored block's id, or the virtual id `get_body` shows for a block people made since the last
 *   checkpoint). A `rev` older than the room's window (`RoomWrites`' base) needs `ifHash` on every
 *   replace, move and delete, as outside a room. Blocks the call inserts get ids at once, so the
 *   reply names them. Refusals carry `edit_body`'s codes: `invalid`, `not_found`, `conflict`.
 * - **Landing** (§6): the judge reads the blocks the call changes, replaces, moves, removes or
 *   adds. A write a person is in the way of is filed as a proposal (or on the run's branch) as in
 *   phase B, after a checkpoint when the room holds unsaved steps, so the proposal's hashes are
 *   the stored ones.
 * - **Applying**: the segment's snapshot first, then the batch goes through the authority like a
 *   person's (`RoomBody.commitAgent`: the schema, profile and size checks, and the per-op policy
 *   under the agent's writer and `forms:write`), whole or not at all. A refusal is the store's own
 *   code and message (`unknown_component`, `missing_scope`, …) or, for the authority's checks,
 *   `invalid` with `details.code`. Committed, everyone else hears `bodySteps` by the agent, and
 *   the op enters the log with its batch (`LoggedOp.body`), so a wake applies the batch again and
 *   never runs the tool twice.
 * - **The reply** keeps `edit_body`'s fields: `rev` (the last checkpoint's while `pending`),
 *   `changed`, `added`, `removed`, `words` and `snapshot`.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import {
  type BodyOp,
  BodyOpError,
  bodyDiff,
  type EditOp,
  expandBlockOps,
  InvariantError,
  opTargets,
  parseBodyOps,
  type SiteGraphStore,
} from "@cloudhal/core-ts";
import {
  agentBlocks,
  agentNameSteps,
  type BatchAnswer,
  type BodyAuthority,
  BodyStepError,
  bodyOpSteps,
  type StepBatch,
} from "@cloudhal/core-ts/body-doc";
import type { LoggedOp } from "@cloudhal/core-ts/live";
import { siteCatalogOf } from "@cloudhal/core-ts/surfaces";
import { bodyError } from "./body-tools.ts";
import { autoSnapshot, type ToolContext, ToolError, toToolError } from "./common.ts";
import type { Lander, Verdict } from "./live-landing.ts";
import type { HeldNode } from "./live-room-graph.ts";

/** The client id an agent's batch carries (`LiveClientId`); its batch id names the request. */
export const AGENT_CLIENT = "mcp_agent";

/** ProseMirror steps (the body-doc's own type; this package does not depend on ProseMirror). */
export type Steps = Awaited<ReturnType<typeof bodyOpSteps>>;

/** An agent's call planned on the room's document. */
export interface AgentEdit {
  batch: StepBatch;
  /** The blocks it changes, replaces, moves or removes, and the ones it adds (§6's targets). */
  blocks: string[];
  /** Each top-level block's markdown before it (`blockTexts()`). */
  before: readonly string[];
  /** The named blocks' hashes before it (stored ids, and the virtual ids it names). */
  named: ReadonlyMap<string, string>;
}

/** What the room's body hands the plan and the commit. */
export interface AgentBodyAccess {
  authority: BodyAuthority;
  store: SiteGraphStore;
  /** Commits the batch whole under the agent's writer (`RoomBody.commitAgent`). */
  commit(batch: StepBatch, actor: LiveActor, formsWrite: boolean): Committed;
  /** Commits naming steps as the room (`RoomBody.nameAs`). */
  name(steps: Steps): void;
  /** True while steps wait for a checkpoint. */
  unsaved: boolean;
  /** A checkpoint now, from inside the room's queue. */
  checkpoint(): Promise<void>;
}

/** The authority's answer, and the store's refusal when the policy gave one. */
export interface Committed {
  answer: BatchAnswer;
  refusal?: { code: string; message: string };
}

export interface AgentEditInput {
  op: Omit<LoggedOp, "seq">;
  /** The call's arguments, its `rev` taken as current when it is in the room's window. */
  args: Record<string, unknown>;
  held: HeldNode & { kind: "entry" };
  /** The op's tool context (its snapshot is the room's segment snapshot). */
  ctx: ToolContext;
  lander?: Lander | undefined;
  /** Ids for inserted blocks (the room's seeded ids). */
  newId: (prefix: string) => string;
}

/** What `RoomWrites` makes of the call: applied (`logged` enters the log) or judged elsewhere. */
export interface AgentEditOutcome {
  result: Record<string, unknown>;
  verdict?: Verdict;
  /** The batch the room committed for the call (`LoggedOp.body`). */
  logged?: LoggedOp["body"];
}

/** `edit_body`'s stale-`rev` rule (`plan` in `body-tools.ts`), against the room's blocks. */
function staleRev(
  ops: readonly BodyOp[],
  known: ReadonlySet<string>,
  entry: ContentEntry,
  rev: unknown,
) {
  if (rev === entry.rev) return;
  const missing = ops.flatMap(opTargets).filter((t) => !known.has(t));
  const unverified = ops.filter(
    (op) => op.op !== "insert" && op.op !== "replaceText" && op.ifHash === undefined,
  );
  if (missing.length || unverified.length)
    throw new ToolError(
      "conflict",
      `the article is at rev ${entry.rev}, you sent ${String(rev)}${missing.length ? `; blocks ${missing.join(", ")} are gone` : "; pass ifHash on replace, move and delete to let the server rebase"}. Read it again with get_body`,
      { rev: entry.rev },
    );
}

const stepError = (e: BodyStepError) =>
  new ToolError(
    e.code,
    `${e.op !== undefined ? `op ${e.op}: ` : ""}${e.message}${e.code === "invalid" ? "" : "; read the body again (get_body)"}`,
    e.op !== undefined ? { op: e.op } : {},
  );

/** The call's operations as steps on the room's document (see the module comment). */
export async function planAgentEdit(
  body: AgentBodyAccess,
  input: Pick<AgentEditInput, "args" | "held" | "newId"> & { requestId: string },
): Promise<AgentEdit> {
  const { args, held } = input;
  if (args.entryId !== held.node.id || args.pageId !== undefined || args.sectionId !== undefined)
    throw new ToolError("invalid", "give the entryId of this article");
  const a = body.authority;
  const version = a.version;
  const doc = a.doc;
  const before = a.blockTexts();
  const { ids, hashes } = await agentBlocks(doc, before);
  const blocks = ids.flatMap((id, i) =>
    id === undefined ? [] : [{ id, hash: hashes[i] as string, markdown: before[i] as string }],
  );
  let ops: BodyOp[];
  try {
    const edits = parseBodyOps(args.ops) as EditOp[];
    const names = edits.flatMap((e) => (e.op === "insertBlock" ? [e.type] : []));
    const site = await siteCatalogOf(body.store, held.node.siteId, names.length ? { names } : {});
    ops = expandBlockOps(edits, blocks, site.blocks);
  } catch (e) {
    if (e instanceof BodyOpError) throw bodyError(e);
    throw e;
  }
  staleRev(ops, new Set(blocks.map((b) => b.id)), held.node, args.rev);
  const added: string[] = [];
  const newId = () => {
    const id = input.newId("blk");
    added.push(id);
    return id;
  };
  let steps: Steps;
  try {
    steps = await bodyOpSteps({ doc, texts: before, ops, codec: a.codec, newId });
  } catch (e) {
    if (e instanceof BodyStepError) throw stepError(e);
    throw e;
  }
  if (steps.length === 0) throw new ToolError("invalid", "the operations change nothing");
  const targets = new Set(ops.flatMap((op) => (op.op === "insert" ? [] : [op.block])));
  const named = new Map<string, string>();
  ids.forEach((id, i) => {
    if (id !== undefined && (doc.child(i).attrs.blockId === id || targets.has(id)))
      named.set(id, hashes[i] as string);
  });
  return {
    batch: {
      version,
      steps: steps.map((s) => s.toJSON()),
      clientId: AGENT_CLIENT,
      batchId: `${AGENT_CLIENT}:${input.requestId}`,
    },
    blocks: [...targets, ...added],
    before,
    named,
  };
}

/** The store's refusal (or the authority's) as `edit_body`'s error. */
function refusalError(c: Committed): ToolError {
  const code = c.answer.kind === "accepted" ? (c.answer.code ?? "refused") : "conflict";
  if (c.refusal)
    return toToolError(new InvariantError(c.refusal.code as never, c.refusal.message)) as ToolError;
  if (code === "claimed")
    return new ToolError(
      "conflict",
      "someone else holds an exclusive claim over a block this changes; wait for it (claim queues you) or work elsewhere",
      { code },
    );
  return new ToolError(
    "invalid",
    code === "too_large"
      ? "the body would grow past its limits (1,000,000 characters or 5,000 blocks)"
      : `the operations cannot apply to the body as people have it now (${code}); read it again (get_body)`,
    { code },
  );
}

/** The reply's `changed`, `added`, `removed` and `words`, from the document before and after. */
async function replyOf(a: BodyAuthority, edit: AgentEdit, rev: number) {
  const after = a.blockTexts();
  const { ids, hashes } = await agentBlocks(a.doc, after);
  const now = new Map<string, string>();
  ids.forEach((id, i) => {
    if (id !== undefined && a.doc.child(i).attrs.blockId === id) now.set(id, hashes[i] as string);
  });
  const was = edit.named;
  const join = (texts: readonly string[]) => texts.filter((t) => t !== "").join("\n\n");
  return {
    rev,
    changed: [...now].filter(([id, h]) => was.has(id) && was.get(id) !== h).map(([id]) => id),
    added: [...now.keys()].filter((id) => !was.has(id)),
    removed: [...was.keys()].filter((id) => !now.has(id)),
    words: bodyDiff(join(edit.before), join(after)).words,
  };
}

/** One agent's `edit_body` on the live body (see the module comment). Throws `ToolError`s. */
export async function editLiveBody(
  body: AgentBodyAccess,
  input: AgentEditInput,
): Promise<AgentEditOutcome> {
  const { op, held, ctx } = input;
  const edit = await planAgentEdit(body, { ...input, requestId: op.requestId });
  const verdict = input.lander?.(held, held, edit.blocks);
  if (verdict && verdict.route !== "apply") {
    // The proposal is checked against the stored body: the room's steps go there first, the
    // blocks it names by the ids the agent read.
    if (body.unsaved) {
      const a = body.authority;
      body.name(await agentNameSteps(a.doc, a.blockTexts(), edit.blocks));
      await body.checkpoint();
    }
    return { result: {}, verdict };
  }
  const snapshot = await autoSnapshot(ctx, held.node.siteId, "edit_body");
  const committed = body.commit(edit.batch, op.actor, op.formsWrite);
  const { answer } = committed;
  if (answer.kind !== "accepted" || answer.refused > 0) throw refusalError(committed);
  const logged = { steps: answer.steps, clientId: answer.clientId, batchId: answer.batchId };
  const result = { ...(await replyOf(body.authority, edit, held.node.rev)), snapshot };
  return { result, ...(verdict ? { verdict } : {}), logged };
}
