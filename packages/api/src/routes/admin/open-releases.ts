/**
 * RFC-0008 §16: an import replaces the nodes the pins of open releases point into, so it waits for
 * them, or cancels them when the operator said so (`cloudhal push --cancel-schedules`).
 */
import { ReleaseService, releaseSummary } from "@cloudhal/core-ts/releases";
import type { Context } from "hono";
import type { Env } from "../../context.ts";
import { type AdminDeps, NO_STORE, OPERATOR_ACTOR } from "./shared.ts";

/** The site's open releases are gone, or the answer that refuses the import. */
export async function clearReleases(
  c: Context<Env>,
  { storage }: AdminDeps,
  o: { siteId: string; cancel: boolean },
): Promise<Response | undefined> {
  const releases = new ReleaseService({ graph: c.get("store"), sql: storage.sql });
  const open = await releases.openReleases(o.siteId);
  if (open.length === 0) return undefined;
  if (!o.cancel)
    return c.json(
      {
        error: "schedules_pending",
        message: `the site has ${open.length} open release(s); cancel them first or push with --cancel-schedules`,
        details: { releases: open.map(releaseSummary) },
      },
      409,
      NO_STORE,
    );
  if (open.some((r) => r.state === "running"))
    return c.json(
      {
        error: "schedules_running",
        message: "a release is being published right now; push again in a minute",
      },
      409,
      NO_STORE,
    );
  for (const r of open)
    await releases.cancel(o.siteId, r.id, { expectedRev: r.rev, by: OPERATOR_ACTOR });
  return undefined;
}
