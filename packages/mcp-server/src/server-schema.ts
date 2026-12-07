/**
 * Tool schemas as the MCP server registers them: the approval fields a gated tool accepts, compiled
 * once per process. The HTTP transport builds a server per request, so the tool list and the
 * compiled validators are built once: compiling every tool's schemas took most of each call's
 * time, and each fresh schema object stayed in the validator's cache for good.
 */
import { fromJsonSchema } from "@modelcontextprotocol/server";
import { defineTools, type ToolDefinition } from "./tools.ts";

const defaultTools = new Map<boolean, ToolDefinition[]>();
/** The tools, once per process for each answer of the store's RFC-0045 capability. */
export function defaultToolList(referenceTypes = false): ToolDefinition[] {
  let tools = defaultTools.get(referenceTypes);
  if (!tools) {
    tools = defineTools({ referenceTypes });
    defaultTools.set(referenceTypes, tools);
  }
  return tools;
}
const compiled = new WeakMap<object, Map<string, ReturnType<typeof fromJsonSchema>>>();

/** `fromJsonSchema` once per schema object and variant (the extra approval fields it gets). */
export function compiledSchema(
  schema: ToolDefinition["inputSchema"],
  variant: string,
  build: () => ToolDefinition["inputSchema"],
): ReturnType<typeof fromJsonSchema<Record<string, unknown>>> {
  let byVariant = compiled.get(schema);
  if (!byVariant) {
    byVariant = new Map();
    compiled.set(schema, byVariant);
  }
  let out = byVariant.get(variant);
  if (!out) {
    out = fromJsonSchema<Record<string, unknown>>(build() as Parameters<typeof fromJsonSchema>[0]);
    byVariant.set(variant, out);
  }
  return out as ReturnType<typeof fromJsonSchema<Record<string, unknown>>>;
}

const gated = (def: ToolDefinition) =>
  def.requiresApproval ||
  def.annotations.destructiveHint === true ||
  // classified calls may need a person (RFC-0007 §10.2)
  def.classify !== undefined;

/** RFC-0058 §6b.1: any call may name the caller's open session run (`open_run`'s). */
const RUN_ID_ARG = {
  type: "string",
  pattern: "^run_[A-Za-z0-9]{6,32}$",
  description:
    "Optional: the id of your open session run (open_run), so this call shows under that run in presence and the audit log.",
};

/** RFC-0058 §7: a node tool's call may name the claim it works under (`claim_work`'s). */
const CLAIM_ID_ARG = {
  type: "string",
  pattern: "^clm_[0-9A-Za-z]{8,24}$",
  description:
    "Optional: the id of your claim on this node (claim_work), when the call works inside it.",
};

/** Arguments that make a tool a node tool (it reads or writes one entry, page, term or menu). */
const NODE_ARGS = ["entryId", "pageId", "termId", "menuId"];

/** True for a tool that takes `claimId`: a node tool without a `claimId` of its own. */
export const takesClaimId = (own: Record<string, unknown>): boolean =>
  !Object.hasOwn(own, "claimId") && NODE_ARGS.some((key) => Object.hasOwn(own, key));

/**
 * The input schema a tool is registered with. Any tool that writes can need a person (manual mode
 * makes every write gated), so with out-of-band approvals it also takes `approvalId`, and with the
 * local fallback `confirmToken`. Every tool takes `runId` (RFC-0058 §7) unless it has a `runId`
 * of its own (`get_run`, `end_run`, `close_run`, `stop_run`), and every node tool `claimId`.
 */
export function registeredInputSchema(
  def: ToolDefinition,
  { approvals, fallback }: { approvals: boolean; fallback: boolean },
) {
  const extended = gated(def) || (approvals && def.annotations.readOnlyHint !== true);
  const variant = extended ? `${approvals ? "a" : ""}${fallback ? "c" : ""}` : "";
  const own = (def.inputSchema.properties as Record<string, unknown> | undefined) ?? {};
  return compiledSchema(def.inputSchema, `r${variant}`, () => ({
    ...def.inputSchema,
    properties: {
      ...own,
      ...(Object.hasOwn(own, "runId") ? {} : { runId: RUN_ID_ARG }),
      ...(takesClaimId(own) ? { claimId: CLAIM_ID_ARG } : {}),
      ...(extended && approvals
        ? {
            approvalId: {
              type: "string",
              pattern: "^appr_[A-Z0-9]{10,40}$",
              description:
                "After a person approved your earlier request in Studio: the approvalId it returned. Same arguments as that request.",
            },
          }
        : {}),
      ...(extended && fallback
        ? {
            confirmToken: {
              type: "string",
              description:
                "Only after a person approved this exact call: the token the server handed back with the approval request.",
            },
          }
        : {}),
    },
  }));
}
