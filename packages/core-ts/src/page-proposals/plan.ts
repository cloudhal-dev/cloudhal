/**
 * What accepting a page proposal (or some of its components) makes of the page now (RFC-0058 §6,
 * phase C3). Each write of the proposal is rebased from the draft it was planned against onto the
 * page as it is, by id, with C2's `rebaseOps` (ops of components not chosen are left out but still
 * read where the agent wrote them), then applied with `patchPage` (repairs and the surface checks,
 * as `patch_draft`), write after write.
 *
 * A component no longer applies (`stale`) when one of its ops lost to a structural change since
 * (its target, or a section or component around it, was removed or moved) or no longer applies to
 * the page (a JSON Patch failure, a failed `test`). Its ops are left out and the rest is tried
 * again; the plan fails only when nothing chosen still applies, or when what applies does not
 * check as a whole (`invalid`). Pure.
 */
import type { Page } from "@cloudhal/core-contracts";
import { rebaseOps } from "../live/page-rebase.ts";
import { type PageShape, shapeOf, structureChanges } from "../live/page-shape.ts";
import type { Catalog } from "../surfaces/catalog/index.ts";
import { type PatchOptions, patchPage, SurfacePatchError } from "../surfaces/patch/page.ts";
import { componentsOf, patchComponents } from "./components.ts";
import { type PageProposalPatch, shapesOf } from "./types.ts";

export interface PlanInput {
  patches: readonly PageProposalPatch[];
  /** The page as stored now. */
  current: Page;
  catalog: Catalog;
  options?: PatchOptions;
  /** Component ids to accept (default: all of them); each must be one of the proposal's. */
  chosen?: readonly string[] | undefined;
}

export type AcceptPlan =
  | {
      ok: true;
      page: Page;
      /** Chosen components that apply, in the proposal's order. */
      applied: string[];
      /** Chosen components that no longer apply. */
      stale: string[];
      repairs: string[];
    }
  | { ok: false; code: "stale" | "invalid"; message: string; stale: string[] };

type Round = { page: Page; repairs: string[] } | { stale: string[] } | { invalid: string };

/** One try with the components in `keep`: the page, or which components failed. */
function applyRound(input: PlanInput, keys: string[][], keep: ReadonlySet<string>): Round {
  const shapes = shapesOf(input.patches);
  let page = input.current;
  const repairs: string[] = [];
  for (const [i, patch] of input.patches.entries()) {
    const own = keys[i] as string[];
    const kept = own.flatMap((k, at) => (keep.has(k) ? [at] : []));
    if (kept.length === 0) continue;
    const theirs = shapes[i] as PageShape;
    const ours = shapeOf(page);
    const skip = new Set(own.flatMap((k, at) => (keep.has(k) ? [] : [at])));
    const r = rebaseOps({
      ops: patch.ops,
      theirs,
      ours,
      changes: structureChanges(theirs, ours),
      skip,
    });
    if (!r.ok) return { stale: r.failed.map((at) => own[at] as string) };
    try {
      const patched = patchPage(page, r.ops, input.catalog, input.options);
      page = patched.value;
      repairs.push(...patched.notes);
    } catch (e) {
      if (!(e instanceof SurfacePatchError)) throw e;
      const [only] = e.issues;
      // A JSON Patch failure names its op (one issue); the surface checks name pointers.
      if (e.issues.length === 1 && only?.op !== undefined && only.reason === undefined)
        return { stale: [own[kept[only.op] as number] as string] };
      return { invalid: e.message };
    }
  }
  return { page, repairs };
}

/** The plan (see the module comment). Throws nothing for a proposal's own components. */
export function planAccept(input: PlanInput): AcceptPlan {
  const order = componentsOf(input.patches).map((c) => c.id);
  const keys = patchComponents(input.patches);
  const chosen = new Set(input.chosen ?? order);
  const stale = new Set<string>();
  const inOrder = (set: ReadonlySet<string>) => order.filter((id) => set.has(id));
  for (let round = 0; round <= order.length; round++) {
    const keep = new Set([...chosen].filter((id) => !stale.has(id)));
    if (keep.size === 0) break;
    const r = applyRound(input, keys, keep);
    if ("page" in r)
      return {
        ok: true,
        page: r.page,
        applied: inOrder(keep),
        stale: inOrder(stale),
        repairs: r.repairs,
      };
    if ("invalid" in r)
      return {
        ok: false,
        code: "invalid",
        message: `the chosen components do not check on the page as it is now: ${r.invalid}`,
        stale: inOrder(stale),
      };
    for (const id of r.stale) stale.add(id);
  }
  return {
    ok: false,
    code: "stale",
    message: `none of the chosen components applies to the page as it is now (${inOrder(stale).join(", ")})`,
    stale: inOrder(stale),
  };
}
