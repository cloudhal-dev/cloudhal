/**
 * An overloaded D1 around a tool call (#984), besides the `overloaded` error itself (`toToolError`)
 * and a refused snapshot (`autoSnapshot`): what the write tools declare for a snapshot still
 * missing, and the audit row, which comes after the work and is refused in the same seconds.
 */
import type { AuditEntry, AuditLog } from "@cloudhal/agent-runtime";
import { OVERLOAD_MESSAGE, OVERLOAD_WAIT_SECONDS } from "@cloudhal/core-ts";
import { isD1Overloaded } from "@cloudhal/storage";
import { type JsonSchema, obj, type ToolDefinition, ToolError } from "./common.ts";

/** `PendingSnapshot`, as a tool's output declares it. */
const PENDING_SNAPSHOT: JsonSchema = {
  ...obj(
    {
      pending: { type: "boolean", enum: [true] },
      message: { type: "string" },
      retryAfterSeconds: { type: "integer" },
    },
    ["pending", "message", "retryAfterSeconds"],
  ),
  description:
    "The change is saved (do not repeat it), but the overloaded database refused its snapshot; the next snapshot includes it",
};

/** Tools whose work is the snapshot itself: refused, they fail. */
const SNAPSHOT_TOOLS = new Set(["create_snapshot", "publish", "rollback"]);

/** `defineTools`' step: a write tool's `snapshot` may be a pending one. */
export function withPendingSnapshot(def: ToolDefinition): ToolDefinition {
  const props = def.outputSchema.properties as Record<string, unknown> | undefined;
  if (!props?.snapshot || SNAPSHOT_TOOLS.has(def.name)) return def;
  const snapshot = { anyOf: [props.snapshot, PENDING_SNAPSHOT] };
  return { ...def, outputSchema: { ...def.outputSchema, properties: { ...props, snapshot } } };
}

/** The call did its work; its audit row was refused. */
class UnrecordedError extends ToolError {}

/** What a finished write left: the first node with a `rev` in its result, or its own `rev`. */
function savedAt(result: unknown): string {
  if (typeof result !== "object" || result === null) return "";
  const own = (result as { rev?: unknown }).rev;
  if (typeof own === "number") return ` The node is now at rev ${own}.`;
  for (const v of Object.values(result) as ({ id?: unknown; rev?: unknown } | null)[])
    if (v && typeof v.id === "string" && typeof v.rev === "number")
      return ` ${v.id} is now at rev ${v.rev}.`;
  return "";
}

/**
 * The audit row of a call that did its work. No call succeeds without its row, so one an
 * overloaded D1 refuses still fails the call; the error then says that a write is saved, and at
 * which `rev`.
 */
export async function recordDone(
  audit: AuditLog | undefined,
  call: { def: ToolDefinition; result: unknown },
  entry: AuditEntry,
): Promise<void> {
  try {
    await audit?.record(entry);
  } catch (e) {
    if (!isD1Overloaded(e)) throw e;
    const message =
      call.def.annotations.readOnlyHint === true
        ? OVERLOAD_MESSAGE
        : `The change is saved: do not repeat it.${savedAt(call.result)} Only the call's audit record was refused, because the database is overloaded. Wait ${OVERLOAD_WAIT_SECONDS} seconds before the next call.`;
    throw new UnrecordedError("overloaded", message, {
      retryable: call.def.annotations.readOnlyHint === true,
      retryAfterSeconds: OVERLOAD_WAIT_SECONDS,
    });
  }
}

/**
 * The audit row of a call that failed with `error`. A row an overloaded D1 refuses never hides
 * that error, and one refused a moment ago is not sent again.
 */
export async function recordFailed(
  audit: AuditLog | undefined,
  error: unknown,
  entry: AuditEntry,
): Promise<void> {
  if (error instanceof UnrecordedError) return;
  await audit?.record(entry).catch((e: unknown) => {
    if (!isD1Overloaded(e)) throw e;
    console.warn(`cloudhal: no audit row for a failed ${entry.tool}: the database is overloaded`);
  });
}
