/**
 * How a live room says no (RFC-0058 §4, §6a.3): an agent's call refused as the tool error it
 * would get outside a room, a person's page patch refused as `rejected {code, issues}` with JSON
 * Pointers (phase C4b), and `save_refused` for ops a checkpoint or a replay could not keep.
 */
import { ContractValidationError, type LiveIssue } from "@cloudhal/core-contracts";
import { InvariantError } from "@cloudhal/core-ts";
import type { LiveNotice, LoggedOp, RoomWriteAnswer } from "@cloudhal/core-ts/live";
import { ToolError, toToolError } from "./common.ts";
import { FieldMovedError } from "./live-room-fields.ts";

type Refused = Extract<RoomWriteAnswer, { status: "refused" }>;

/** An agent's call refused: the tool error, and the `field_moved` notice when that was why. */
export function refused(e: unknown): Refused {
  const err = toToolError(e);
  if (!(err instanceof ToolError)) throw err;
  return {
    status: "refused",
    error: {
      code: err.code,
      message: err.message,
      ...(Object.keys(err.details).length ? { details: { ...err.details } } : {}),
    },
    notices: e instanceof FieldMovedError ? [e.notice] : [],
  };
}

const CODE = /^[a-z][a-z_]{0,63}$/;
const codeOf = (value: unknown, fallback: string): string =>
  typeof value === "string" && CODE.test(value) ? value : fallback;
const pointerOf = (value: unknown): { pointer?: string } =>
  typeof value === "string" && value.length <= 1024 && (value === "" || value.startsWith("/"))
    ? { pointer: value }
    : {};

/** One issue of a store refusal's `details.issues` as a `LiveIssue`: what a person must do, or why. */
function issueOf(raw: unknown, code: string): LiveIssue {
  const i = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    code: codeOf(i.needsPerson ?? i.reason ?? i.code, code),
    ...pointerOf(i.path ?? i.pointer),
  };
}

/**
 * A person's page patch the store's writer refused (§4's per-op checks under their actor:
 * `checkCatalog`, a Form without `forms:write`, captions): the code, the issues and the words.
 * Anything else is not a refusal and is thrown.
 */
export function checkRefusal(e: unknown): {
  code: string;
  issues: LiveIssue[];
  messages: string[];
} {
  if (e instanceof InvariantError) {
    const raw = Array.isArray(e.details.issues) ? (e.details.issues as unknown[]) : [];
    const issues = raw.slice(0, 100).map((i) => issueOf(i, e.code));
    return {
      code: e.code,
      issues: issues.length ? issues : [{ code: e.code }],
      messages: [e.message],
    };
  }
  if (e instanceof ContractValidationError)
    return {
      code: "invalid",
      issues: e.errors
        .slice(0, 100)
        .map((x) => ({ code: "invalid", ...pointerOf(x.instancePath) })),
      messages: [e.message],
    };
  if (e instanceof ToolError) {
    const code = codeOf(e.code, "invalid");
    return { code, issues: [{ code }], messages: [e.message] };
  }
  throw e;
}

/**
 * Tells each actor which of its ops were not saved (`save_refused`), once per op unless they were
 * dropped; returns how far ops were told.
 */
export function tellRefused(
  notify: ((actorId: string, notice: LiveNotice) => void) | undefined,
  ops: readonly LoggedOp[],
  told: { dropped: boolean; through: number },
): number {
  if (!notify) return told.through;
  const byActor = new Map<string, number[]>();
  for (const op of ops) {
    if (!told.dropped && op.seq <= told.through) continue;
    byActor.set(op.actor.id, [...(byActor.get(op.actor.id) ?? []), op.seq]);
  }
  const through = told.dropped ? told.through : Math.max(told.through, ...ops.map((o) => o.seq));
  for (const [actorId, seqs] of byActor) {
    const [first, ...rest] = seqs.slice(-1000);
    if (first !== undefined)
      notify(actorId, { code: "save_refused", seqs: [first, ...rest], dropped: told.dropped });
  }
  return through;
}
