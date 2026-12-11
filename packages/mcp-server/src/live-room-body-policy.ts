/**
 * A body room's per-op policy (RFC-0058 §4 "Write checks run per op", phase D3): what the body
 * authority asks (`BodyPolicy`) once per batch, after the rebase and its own checks, before it
 * commits anything. The room takes steps only from people whose join gave them edit access
 * (`content:write` on the node, or an own grant on their article checked as the batch is taken,
 * #619, `live-room-own.ts`), so here the batch meets the store writer's checks of a body edit
 * under its sender: a Form change needs `forms:write`, and directive and fence names, directive
 * props and video captions are judged against the site's catalog (`bodyOpChecker`).
 *
 * A step that touches a stored block under someone else's exclusive claim (§6) is refused
 * `claimed`. Each step is judged on the blocks it made against the blocks it replaced; the first
 * step the checks refuse is refused with every step after it (§4: refusal is a suffix), with the store's
 * code (`missing_scope`, `unknown_component`, `invalid_props`, `invalid_surface`, …).
 */
import type { BodyOpCheck } from "@cloudhal/core-ts";
import { type BodyPolicy, changedBlocks, type PolicyInput } from "@cloudhal/core-ts/body-doc";

/** What the policy knows of the batch being judged (set by the room around `receive`). */
export interface BodyWriter {
  formsWrite: boolean;
  /** Someone else's exclusive claim on one of these stored blocks refuses the step (`claimed`). */
  claimed?: (ids: readonly string[]) => boolean;
  /** Told the store's refusal of a step (an agent's call answers with its message, D4). */
  refused?: (refusal: { code: string; message: string }) => void;
}

export interface PolicyContext {
  check: () => BodyOpCheck | undefined;
  /** The writer of the batch being judged; nothing outside a person's batch. */
  writer: () => BodyWriter | undefined;
  /** A top-level block's markdown (the authority's cache). */
  markdownOf: (block: PolicyInput["doc"]) => string;
  /** The body as stored (names it uses are not fresh). */
  stored: () => string;
}

/** The room's policy for its body authority. */
export function bodyPolicy(context: PolicyContext): BodyPolicy {
  return (input) => {
    const check = context.check();
    const writer = context.writer();
    if (!check || !writer) return { ok: true };
    const stored = context.stored();
    for (const [i, s] of input.steps.entries()) {
      const ids = s.blocks.ids.filter((id): id is string => id !== null);
      if (ids.length > 0 && writer.claimed?.(ids)) return { ok: false, code: "claimed", from: i };
      const after = input.steps[i + 1]?.before ?? input.doc;
      const changed = changedBlocks(s.before, after, s.step);
      if (changed.added.length === 0 && changed.removed.length === 0) continue;
      const refusal = check({
        next: changed.added.map(context.markdownOf).join("\n\n"),
        before: changed.removed.map(context.markdownOf).join("\n\n"),
        stored,
        formsWrite: writer.formsWrite,
      });
      if (refusal) {
        writer.refused?.(refusal);
        return { ok: false, code: refusal.code, from: i };
      }
    }
    return { ok: true };
  };
}
