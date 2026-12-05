/**
 * One Build chat round (RFC-0020 §6), moved out of `runBuildTurn` (RFC-0054 P4c): the model's
 * answer is read step by step, each step repaired, checked and written, steps that wait for a
 * later one held back, and RFC-0054 §3's docs line taken once per turn, before any ops line.
 * Worker-safe; the model, the store and the events come in through `BuildTurnDeps`.
 */
import type { Page } from "@cloudhal/core-contracts";
import {
  type PatchIssue,
  type PatchOp,
  patchPage,
  SurfacePatchError,
} from "@cloudhal/core-ts/surfaces";
import { notifyBuild } from "@cloudhal/mcp-server";
import type { AiMessage, AiUsage } from "./ai/client.ts";
import { componentPaths, componentsIn, JsonObjectReader, parseLine } from "./build-lines.ts";
import { stepRefusal } from "./build-refusals.ts";
import type { BuildTurnDeps } from "./build-turn.ts";

/** Enough for a full landing page in small steps. */
export const BUILD_OUTPUT_TOKENS = 8192;
export const TOOL = "build_chat";
/** Steps held back at most, waiting for a later step (see `applyStep`). */
/** A carousel slide is a few components and models add one per step: enough room for two slides. */
const MAX_HELD = 8;
/**
 * Issues a later step can resolve: a missing root, a child id not added yet, a container that has
 * fewer children than it needs so far (carousel slides, a marquee's items).
 */
export const WAITING =
  /^(one component has id "root"|no component "|a [a-z]+ carousel needs at least \d+ slides|at least \d+ children to scroll)/;
/** While a step is held, a path into what it adds does not exist yet. */
const WAITING_WHILE_HELD = /the path does not exist$/;

const issueText = (i: Pick<PatchIssue, "path" | "message">) => `${i.path || "/"} ${i.message}`;

/** What a turn changes as it goes: the page as stored and the model's accepted steps. */
export interface TurnState {
  page: Page;
  steps: number;
  /** RFC-0054 §3: the turn's docs line was taken, or an ops line came first. */
  docsClosed: boolean;
}

/**
 * The turn's writer. Steps refused only because they refer to something a later step adds (a
 * surface without its `root` yet, a child id not added yet) are held and tried again together with
 * the next step: models do not always write in the order the checks need. At most `MAX_HELD` steps
 * wait; what still waits at the end of a round is refused.
 */
export function turnSteps(deps: BuildTurnDeps, state: TurnState) {
  let held: PatchOp[] = [];
  let heldSteps = 0;

  /** Writes `ops` on the page (with Cloudhal's repairs); throws what the checks refuse. */
  const write = async (raw: PatchOp[], read: string[] = [], system = false) => {
    const addressed = componentPaths(state.page, raw, deps.catalog.id);
    const ops = addressed.ops;
    const patched = patchPage(state.page, ops, deps.catalog);
    state.page = await deps.write(patched.value);
    if (!system) state.steps++;
    const repairs = [...read, ...addressed.notes, ...patched.notes];
    deps.emit({
      type: "step",
      ok: true,
      rev: state.page.rev,
      ops: ops.length,
      repairs,
      ...(system ? { system: true as const } : {}),
    });
    const page = state.page;
    await notifyBuild(() =>
      deps.build?.pageChanged({
        siteId: deps.siteId,
        page,
        tool: TOOL,
        actor: deps.actor,
        ops,
        repairs,
      }),
    );
  };
  const waits = (e: unknown) =>
    e instanceof SurfacePatchError &&
    e.issues.every(
      (i) => WAITING.test(i.message) || (held.length > 0 && WAITING_WHILE_HELD.test(i.message)),
    );

  const applyStep = async (ops: PatchOp[], read: string[] = []): Promise<string[]> => {
    let together: unknown;
    try {
      // With steps held back: first all together, as the model meant them.
      await write([...held, ...ops], read);
      held = [];
      heldSteps = 0;
      return [];
    } catch (e) {
      together = e;
    }
    let alone: unknown = together;
    if (held.length > 0)
      try {
        // A held step may never become valid: the new step on its own; the held keep waiting.
        await write(ops, read);
        return [];
      } catch (e) {
        alone = e;
      }
    // Still only waiting for a later step: hold this one too.
    if (waits(together) && heldSteps < MAX_HELD) {
      held = [...held, ...ops];
      heldSteps++;
      return [];
    }
    // Refused by the checks (patchPage or the store's catalog rules): the lines name what fits.
    const refusal = stepRefusal(alone);
    const issues = refusal.checked
      ? refusal.issues.map(issueText)
      : refusal.issues.map((i) => i.message);
    deps.emit({ type: "step", ok: false, issues });
    // RFC-0054 §5: only a person can fix these; they are shown to the person, not retried.
    if (refusal.needsPerson.length) deps.emit({ type: "needsPerson", needs: refusal.needsPerson });
    await notifyBuild(() =>
      deps.build?.patchRejected({
        siteId: deps.siteId,
        pageId: deps.pageId,
        tool: TOOL,
        actor: deps.actor,
        issues: refusal.issues,
      }),
    );
    // A stale write means someone else saved: read the page again for the next step.
    if (!refusal.checked) state.page = await deps.load().catch(() => state.page);
    return issues.filter((_, n) => !refusal.issues[n]?.person);
  };

  /** What still waits at the end of a round is refused with what it waits for. */
  const flushHeld = async (): Promise<string[]> => {
    if (held.length === 0) return [];
    const ops = held;
    held = [];
    heldSteps = MAX_HELD; // refuse now rather than hold again
    const issues = await applyStep(ops);
    heldSteps = 0;
    return issues;
  };
  return { write, applyStep, flushHeld };
}

export type TurnSteps = ReturnType<typeof turnSteps>;

export interface RoundContext {
  readonly deps: BuildTurnDeps;
  readonly messages: AiMessage[];
  readonly usage: AiUsage;
  readonly state: TurnState;
  readonly steps: TurnSteps;
}

export interface RoundResult {
  readonly refused: string[];
  readonly output: string;
  /** RFC-0054 §3: the names of the turn's docs line, when this answer asked for docs. */
  readonly docs?: string[] | undefined;
}

/** A line of the answer: shown, applied, or refused with what to do instead. */
async function handleLine(
  line: string,
  ctx: RoundContext,
  at: { done: boolean; docs?: string[]; refused: string[] },
) {
  const parsed = parseLine(line);
  // After done or a docs line, the rest of the answer is read (for the usage) but not acted on.
  if (!parsed || at.done || at.docs) return;
  const { deps, state } = ctx;
  if ("say" in parsed) deps.emit({ type: "say", text: parsed.say });
  else if ("done" in parsed) at.done = true;
  else if ("docs" in parsed && !state.docsClosed) {
    state.docsClosed = true;
    at.docs = parsed.docs;
  } else if ("docs" in parsed || "invalid" in parsed) {
    const issue =
      "invalid" in parsed
        ? parsed.invalid
        : "one docs line per turn, before any ops line: write your steps now";
    at.refused.push(issue);
    deps.emit({ type: "step", ok: false, issues: [issue] });
  } else {
    state.docsClosed = true;
    at.refused.push(
      ...(await ctx.steps.applyStep(
        parsed.ops,
        "repaired" in parsed && parsed.repaired ? [parsed.repaired] : [],
      )),
    );
  }
}

/** One round: the model's answer, read step by step; returns what was refused. */
export async function readRound(round: number, ctx: RoundContext): Promise<RoundResult> {
  const { deps } = ctx;
  deps.emit({ type: "round", round });
  const at: { done: boolean; docs?: string[]; refused: string[] } = { done: false, refused: [] };
  let output = "";
  const reader = new JsonObjectReader();
  let objects = 0;
  let lastGhost = "";
  for await (const event of deps.transport.stream({
    model: deps.model,
    messages: ctx.messages,
    maxTokens: deps.maxTokens ?? BUILD_OUTPUT_TOKENS,
    gateway: deps.gateway,
    signal: deps.signal,
  })) {
    if (event.type === "usage") {
      ctx.usage.inputTokens += event.inputTokens;
      ctx.usage.outputTokens += event.outputTokens;
      continue;
    }
    if (!at.docs) output += event.text;
    for (const item of reader.push(event.text))
      if ("object" in item) {
        objects++;
        await handleLine(item.object, ctx, at);
      }
    const ghost = at.done || at.docs ? "" : componentsIn(reader.partial).join(",");
    if (ghost && ghost !== lastGhost) {
      lastGhost = ghost;
      deps.emit({ type: "writing", components: ghost.split(",") });
    }
  }
  for (const item of reader.end())
    if ("object" in item && !at.done) {
      objects++;
      await handleLine(item.object, ctx, at);
    }
  // Prose alone is not a step: say once what Build reads.
  if (objects === 0 && !at.done)
    at.refused.push(
      'no JSON object in the answer: write only JSON Lines ({"say"}, {"ops"}, {"done"})',
    );
  at.refused.push(...(await ctx.steps.flushHeld()));
  return { refused: at.refused, output, ...(at.docs ? { docs: at.docs } : {}) };
}
