/**
 * Where an agent's tool call is (RFC-0058 §3): the node from `audit-subject.ts`'s extraction (or
 * the node a create made), made as precise as the call's arguments allow. `edit_body` ops name
 * blocks; `patch_draft` ops name JSON Pointers. Several blocks, or pointers with nothing in
 * common, leave the locator at the field or the node: never a guess.
 */
import type { LiveLocator } from "@cloudhal/core-contracts";
import { createdNode, nodeOfArgs } from "./audit-subject.ts";

const BLOCK = /^blk_[0-9A-Za-z]{8,24}$/;
const MAX_POINTER = 1024;

type Finer = Pick<LiveLocator, "field" | "block" | "pointer">;

/** The one block every op of `edit_body` names (`block`, or `after` for an insert), if one. */
function oneBlock(ops: unknown): string | undefined {
  if (!Array.isArray(ops)) return undefined;
  const named = new Set<string>();
  for (const op of ops) {
    if (typeof op !== "object" || op === null) return undefined;
    for (const key of ["block", "after"]) {
      const value = (op as Record<string, unknown>)[key];
      if (typeof value === "string") named.add(value);
    }
  }
  const [only] = named;
  return named.size === 1 && only && only.length <= 28 && BLOCK.test(only) ? only : undefined;
}

/** The longest JSON Pointer every op of `patch_draft` lies under (at least one segment). */
function commonPointer(ops: unknown): string | undefined {
  if (!Array.isArray(ops) || ops.length === 0) return undefined;
  let common: string[] | undefined;
  for (const op of ops) {
    const path =
      typeof op === "object" && op !== null ? (op as { path?: unknown }).path : undefined;
    if (typeof path !== "string" || !path.startsWith("/") || path.length > MAX_POINTER)
      return undefined;
    const parts = path.slice(1).split("/");
    if (common === undefined) common = parts;
    else {
      let i = 0;
      while (i < common.length && i < parts.length && common[i] === parts[i]) i++;
      common = common.slice(0, i);
    }
    if (common.length === 0) return undefined;
  }
  // `-` (append) names no existing element: point at its parent.
  if (common?.at(-1) === "-") common = common.slice(0, -1);
  return common && common.length > 0 ? `/${common.join("/")}` : undefined;
}

/** What a tool's arguments say below the node. */
const FINER: Readonly<Record<string, (args: Record<string, unknown>) => Finer>> = {
  edit_body: (args) => {
    const block = oneBlock(args.ops);
    return {
      field: typeof args.pageId === "string" ? "sections" : "body",
      ...(block ? { block } : {}),
    };
  },
  get_body: (args) => ({ field: typeof args.pageId === "string" ? "sections" : "body" }),
  patch_draft: (args) => {
    const pointer = commonPointer(args.ops);
    return pointer ? { pointer } : {};
  },
};

/**
 * The locator of a call on `siteId`: the node its arguments name (or, for a create, the node its
 * result names), with what the arguments say below it. Nothing when the call names no node.
 */
export function locatorOf(
  tool: string,
  args: Record<string, unknown>,
  siteId: string,
  result?: unknown,
): LiveLocator | undefined {
  const node = nodeOfArgs(tool, args) ?? createdNode(tool, result)?.node;
  if (!node) return undefined;
  const finer = FINER[tool]?.(args) ?? {};
  return { siteId, node: { kind: node.kind, id: node.id }, ...finer };
}

/** The same locator at node level (when a finer part would not pass the contract). */
export const nodeLocator = (at: LiveLocator): LiveLocator => ({
  siteId: at.siteId,
  node: { kind: at.node.kind, id: at.node.id },
});

export { commonPointer, oneBlock };
