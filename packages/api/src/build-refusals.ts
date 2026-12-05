/**
 * Build chat's refused steps as the model reads them (RFC-0020 §6, RFC-0051 §3). A step is refused
 * by `patchPage` (`SurfacePatchError`) or by the store's writer (`InvariantError`: the catalog rules
 * `unknown_component` and `catalog_unsupported`, `invalid_props`, `invalid_surface`). Both carry
 * `issues` with a JSON Pointer and what fits there (`alternatives`, `allowedProps`,
 * `allowedValues`); each becomes one line naming them, so the next step can use a name the site
 * knows. Such a refusal is "checked": the page did not change, so it is not read again. Anything
 * else (a stale write, a lost connection) is one line, and the page is read again.
 */
import { InvariantError } from "@cloudhal/core-ts";
import { type PatchIssue, SurfacePatchError } from "@cloudhal/core-ts/surfaces";

/** The writer's refusals whose `details.issues` point into the page. */
const CHECKED: ReadonlySet<string> = new Set([
  "unknown_component",
  "catalog_unsupported",
  "invalid_props",
  "invalid_surface",
]);

/** At most this many names are listed on one line. */
const LIST = 8;

type Issue = Pick<PatchIssue, "path" | "message"> & {
  readonly alternatives?: readonly string[];
  readonly allowedProps?: readonly string[];
  readonly allowedValues?: readonly unknown[];
};

export interface StepRefusal {
  readonly issues: Pick<PatchIssue, "path" | "message">[];
  /** The checks refused it: nothing was written, so the page need not be read again. */
  readonly checked: boolean;
}

const list = (xs: readonly unknown[]) =>
  xs
    .slice(0, LIST)
    .map((x) => (typeof x === "string" ? x : JSON.stringify(x)))
    .join(", ");

/** An issue's message with what fits at its pointer (each list at most `LIST` long). */
export function withFits(i: Issue): string {
  const parts = [i.message];
  if (i.alternatives?.length && !i.message.includes("Closest:"))
    parts.push(`use one of: ${list(i.alternatives)}`);
  if (i.allowedValues?.length) parts.push(`allowed values: ${list(i.allowedValues)}`);
  if (i.allowedProps?.length) parts.push(`allowed props: ${list(i.allowedProps)}`);
  return parts.join("; ");
}

const isIssue = (x: unknown): x is Issue =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as Issue).path === "string" &&
  typeof (x as Issue).message === "string";

/** A writer refusal's issues, or undefined when it has none that point into the page. */
function writerIssues(e: InvariantError): Issue[] | undefined {
  if (!CHECKED.has(e.code)) return undefined;
  const raw = e.details.issues;
  const issues = Array.isArray(raw) ? raw.filter(isIssue) : [];
  if (issues.length === 0) return undefined;
  // `invalid_props` issues point into the props of one section (`details.sectionId`).
  const at = typeof e.details.sectionId === "string" ? `${e.details.sectionId} ` : "";
  return issues.map((i) => (i.path.startsWith("/") ? i : { ...i, path: `${at}props/${i.path}` }));
}

/** What a refused step tells the model, and whether the page must be read again. */
export function stepRefusal(error: unknown): StepRefusal {
  const issues =
    error instanceof SurfacePatchError
      ? error.issues
      : error instanceof InvariantError
        ? writerIssues(error)
        : undefined;
  if (issues)
    return {
      issues: issues.map((i) => ({ path: i.path, message: withFits(i) })),
      checked: true,
    };
  return {
    issues: [{ path: "/", message: error instanceof Error ? error.message : String(error) }],
    checked: false,
  };
}
