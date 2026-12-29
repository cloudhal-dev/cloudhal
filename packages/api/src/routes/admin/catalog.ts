/**
 * RFC-0051 §4 "Deploy audit": `POST /api/admin/sites/:siteId/catalog/check` ← `{ hash, attempts? }`,
 * called by `cloudhal deploy` once for each site the deployed site Worker serves. The operator's
 * only (the deployment token, `ROUTE_SCOPES`), acting as the operator.
 *
 * First it marks the whole site as changed, for an hour (RFC-0059 A7), whatever comes of the check.
 *
 * 1. It asks the site Worker for its catalog afresh (`siteCatalogOf(…, { fresh: true })`) until the
 *    reported manifest hash equals `hash`, the one the CLI built from the theme it deployed:
 *    `attempts` tries (1–6, default 6), waiting 250 ms, then twice as long each time (at most
 *    2 s), so a Worker version still rolling out is waited for, briefly.
 * 2. Matched: the published nodes are checked against that catalog (`checkPublishedBlocks`) and an
 *    audit row `catalog.check` records the counts. 200 `{ matched: true, catalogVersion, hash,
 *    counts }`.
 * 3. Not matched in time: an audit row with outcome `error`, and 409 `catalog_pending` with the
 *    hash the site reported (none: the Worker gave no manifest). The CLI warns and the deploy
 *    goes on: this never fails a deploy.
 *
 * A deployment that asks no site Worker for its catalog (no `CatalogSupport`: a local admin, a
 * test) answers 409 `catalog_unavailable` at once, without waiting or an audit row.
 */
import { checkPublishedBlocks, markWholeSites, WHOLE_SITE_HOLD_MS } from "@cloudhal/core-ts";
import { siteCatalogOf } from "@cloudhal/core-ts/surfaces";
import { Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest, notFound } from "../../errors.ts";
import { param } from "../../params.ts";
import { NO_STORE, OPERATOR_ACTOR } from "./shared.ts";

const HASH = /^[0-9a-f]{64}$/;
export const CATALOG_CHECK_WAIT = { attempts: 6, firstMs: 250, maxMs: 2000 } as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function attemptsOf(raw: unknown): number {
  if (raw === undefined) return CATALOG_CHECK_WAIT.attempts;
  if (
    !Number.isInteger(raw) ||
    (raw as number) < 1 ||
    (raw as number) > CATALOG_CHECK_WAIT.attempts
  )
    throw badRequest(`attempts: 1 to ${CATALOG_CHECK_WAIT.attempts}`);
  return raw as number;
}

export function catalogAdminRoutes(): Hono<Env> {
  return new Hono<Env>().post("/sites/:siteId/catalog/check", async (c) => {
    const store = c.get("store");
    const siteId = param(c, "siteId");
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || typeof b.hash !== "string" || !HASH.test(b.hash))
      throw badRequest("a JSON body { hash, attempts? }: the manifest hash the deploy built");
    const attempts = attemptsOf(b.attempts);
    if (!(await store.getSite(siteId))) throw notFound("site not found");
    // RFC-0059 A7: isolates of the version before may write for a while yet, maybe without marks.
    await markWholeSites(store.sql, {
      siteId,
      at: new Date().toISOString(),
      holdMs: WHOLE_SITE_HOLD_MS,
    });
    if (!store.catalog)
      return c.json(
        {
          error: "catalog_unavailable",
          message: "this deployment does not ask its site Workers for their catalog",
        },
        409,
        NO_STORE,
      );
    const started = Date.now();
    let reported: string | undefined;
    let version = "";
    for (let i = 0; i < attempts; i++) {
      if (i > 0)
        await sleep(Math.min(CATALOG_CHECK_WAIT.firstMs * 2 ** (i - 1), CATALOG_CHECK_WAIT.maxMs));
      const site = await siteCatalogOf(store, siteId, { fresh: true });
      reported = site.hash;
      version = site.version;
      if (reported === b.hash) break;
    }
    const audit = {
      at: new Date().toISOString(),
      actor: OPERATOR_ACTOR,
      siteId,
      tool: "catalog.check",
      decision: "allow" as const,
    };
    if (reported !== b.hash) {
      await c.get("audit")?.record({
        ...audit,
        outcome: "error",
        input: { expected: b.hash, reported: reported ?? null, attempts, via: "deploy-token" },
        reason: "the site Worker did not report the deployed catalog in time",
        durationMs: Date.now() - started,
      });
      return c.json(
        {
          error: "catalog_pending",
          message: reported
            ? "the site Worker reports another catalog than the one deployed (still rolling out, or another Worker serves the site)"
            : "the site Worker reported no catalog manifest",
          expected: b.hash,
          reported: reported ?? null,
        },
        409,
        NO_STORE,
      );
    }
    const counts = await checkPublishedBlocks(store, siteId);
    await c.get("audit")?.record({
      ...audit,
      outcome: "ok",
      input: { hash: b.hash, catalogVersion: version, ...counts, via: "deploy-token" },
      reason: `catalog check after deploy: ${counts.broken} broken block(s) in ${counts.nodesWithDrops} of ${counts.checked} published node(s)`,
      durationMs: Date.now() - started,
    });
    return c.json({ matched: true, catalogVersion: version, hash: b.hash, counts }, 200, NO_STORE);
  });
}
