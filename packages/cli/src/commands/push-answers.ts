/** What `cloudhal push` says when the deployment refuses it, sent as a bundle or in pages. */
import { InvariantError, SyncConflictError } from "@cloudhal/core-ts";

/** Elements whose text is no message either. */
const DROPPED = [
  { open: "<style", close: "</style>" },
  { open: "<svg", close: "</svg>" },
] as const;

/**
 * Every tag as a space, `<style>` and `<svg>` with what is inside. One pass: the text comes from the
 * network, and a closer that is missing is looked for once (AGENTS.md rule 13).
 */
export function withoutTags(html: string): string {
  const unclosed = new Set<string>();
  /** Where what starts at `at` ends; undefined when it is no tag. */
  const endOf = (at: number): number | undefined => {
    for (const { open, close } of DROPPED) {
      if (unclosed.has(close) || !html.startsWith(open, at)) continue;
      const end = html.indexOf(close, at + open.length);
      if (end >= 0) return end + close.length;
      unclosed.add(close);
    }
    if (html[at + 1] === ">" || unclosed.has(">")) return undefined;
    const end = html.indexOf(">", at + 1);
    if (end >= 0) return end + 1;
    unclosed.add(">");
    return undefined;
  };
  let out = "";
  let from = 0;
  let at = html.indexOf("<");
  while (at >= 0) {
    const end = endOf(at);
    if (end !== undefined) {
      out += `${html.slice(from, at)} `;
      from = end;
    }
    at = html.indexOf("<", end ?? at + 1);
  }
  return out + html.slice(from);
}

/** Error bodies may be HTML pages (e.g. a not-yet-live workers.dev host); keep messages short. */
export function brief(body: string): string {
  const text = withoutTags(body).replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

interface Refusal {
  readonly error: string;
  readonly message: string;
  readonly details: Record<string, unknown>;
}

/** The API's `{error, message, details?}`; undefined for any other body. */
function refusalOf(body: string): Refusal | undefined {
  try {
    const { error, message, details } = JSON.parse(body) as Record<string, unknown>;
    if (typeof error !== "string" || typeof message !== "string") return undefined;
    return { error, message, details: (details ?? {}) as Record<string, unknown> };
  } catch {
    return undefined;
  }
}

/** An answer of the deployment that ended a push. */
export class PushRefusedError extends Error {
  override readonly name = "PushRefusedError";
  readonly status: number;
  /** The refusal's `error`: `import_expired`, `site_changed`, … */
  readonly code: string | undefined;
  readonly body: string;

  constructor(status: number, body: string) {
    super(`push failed (${status}): ${brief(body)}`);
    this.status = status;
    this.code = refusalOf(body)?.error;
    this.body = body;
  }
}

/** A refusal `pushPages` made before the deployment had to, as the deployment would word it. */
export function asRefused(e: unknown): PushRefusedError | undefined {
  if (e instanceof PushRefusedError) return e;
  if (e instanceof SyncConflictError)
    return new PushRefusedError(
      409,
      JSON.stringify({
        error: "conflict",
        message: e.message,
        details: { differing: e.differing },
      }),
    );
  if (e instanceof InvariantError)
    return new PushRefusedError(
      409,
      JSON.stringify({ error: e.code, message: e.message, details: e.details }),
    );
  return undefined;
}

/**
 * A first push refused because the deployment already has this site (SyncConflictError), or got it
 * while the push was applied (`site_changed`: a bootstrap only writes where no node was).
 */
export function alreadyHasSite({ status, body }: PushRefusedError): boolean {
  const refusal = status === 409 ? refusalOf(body) : undefined;
  return (
    refusal?.error === "site_changed" ||
    (refusal?.error === "conflict" && refusal.message.includes("already has site"))
  );
}

/** RFC-0063 §1: the nodes edited there. */
function siteChanged(details: Record<string, unknown>): string {
  const nodes = Array.isArray(details.nodes) ? (details.nodes as string[]) : [];
  const total = typeof details.total === "number" ? details.total : nodes.length;
  const shown = nodes.length ? ` (${nodes.slice(0, 5).join(", ")}${total > 5 ? ", …" : ""})` : "";
  return `the site was edited on the deployment while the push was being applied: ${total} node(s) changed${shown}. None of its content was overwritten.\nRun \`cloudhal pull\` to bring those edits here first, or \`cloudhal push --replace\` again to overwrite them.`;
}

function openReleases(details: Record<string, unknown>): string {
  const releases = (Array.isArray(details.releases) ? details.releases : []) as {
    id: string;
    state: string;
    executeAt?: string;
    title?: string;
  }[];
  const list = releases
    .map(
      (r) =>
        `  ${r.id} ${r.state}${r.executeAt ? ` at ${r.executeAt}` : ""}${r.title ? ` — ${r.title}` : ""}`,
    )
    .join("\n");
  return `the deployment has open releases; a push replaces the graph their pinned versions point into:\n${list}\nCancel them in Studio, or push with --cancel-schedules.`;
}

/** What to tell the person who pushed. */
export function explained(refused: PushRefusedError): Error {
  const { status, body } = refused;
  const refusal = refusalOf(body);
  if (status !== 409 || !refusal) return refused;
  const { error, message, details } = refusal;
  switch (error) {
    case "site_changed":
      return new Error(siteChanged(details));
    case "schedules_pending":
      return new Error(openReleases(details));
    case "conflict":
      if (details.code === "gc_in_progress")
        return new Error(
          `the deployment is removing old versions right now: ${message}\nPush again in a few minutes.`,
        );
      return new Error(
        `the deployment has diverged from your local copy: ${brief(body)}\nRun \`cloudhal pull\` first, or \`cloudhal push --replace\` to overwrite.`,
      );
    default:
      return new Error(message);
  }
}
