/**
 * The retention sweep as the operator's (RFC-0059 3a-C, #767), behind the deployment token:
 *
 * - `GET /api/admin/gc[?siteId=]` → `{ modes, sites }`: `CLOUDHAL_GC` as the deployment reads it
 *   and, per site the sweep has looked at, the pass under way, the last finished one, its report
 *   (per step: counts, bytes, and every skip such as `roots_over_budget`) and the marks standing.
 * - `POST /api/admin/gc` ← `{ siteId?, dryRun? }` → 202 `{ siteId, more, busy?, report }`: one
 *   sweep run, on the given site or the due one, within the plan's budget. `dryRun` runs every
 *   phase that is not `off` as `report`. `cloudhal gc --remote` calls it while `more` is true.
 * - `POST /api/admin/gc/move-bodies` ← `{ siteId, dryRun?, from? }` → 202
 *   `{ siteId, more, dryRun, cursor, run, pass }`: one budgeted run copying the site's old global
 *   bodies under its key (RFC-0059 3a-B2, #766, `moveBodies`); the pass resumes from the cursor
 *   kept in `gc_moves`. A dry run writes nothing and goes on from `from` (the last `cursor`).
 *   `cloudhal gc --move-bodies --remote` calls it while `more` is true.
 *
 * An unknown phase or value in `CLOUDHAL_GC` answers 503 `gc_config_invalid` on both.
 */
import {
  describeGcModes,
  GC_BUDGETS,
  type GcModes,
  gcStates,
  MOVE_BODIES_BUDGETS,
  moveBodies,
  parseGcModes,
  reportOnly,
  runGc,
} from "@cloudhal/core-ts";
import { Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { type AdminDeps, NO_STORE, OPERATOR_ACTOR } from "./shared.ts";

const SITE_ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const HASH = /^[0-9a-f]{64}$/;

function modesOf(deps: AdminDeps): GcModes | { error: string } {
  try {
    return parseGcModes(deps.gc?.gc);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function siteIdOf(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || raw.length > 48 || !SITE_ID.test(raw))
    throw badRequest("siteId: a site id");
  return raw;
}

const invalid = (error: string) => ({ error: "gc_config_invalid", message: error });

/** A dry run's resume point: a body hash, or nothing. */
function fromOf(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || raw.length !== 64 || !HASH.test(raw))
    throw badRequest("from: a body hash");
  return raw;
}

export function gcAdminRoutes(deps: AdminDeps): Hono<Env> {
  return new Hono<Env>()
    .get("/gc", async (c) => {
      const modes = modesOf(deps);
      if ("error" in modes) return c.json(invalid(modes.error), 503, NO_STORE);
      const siteId = siteIdOf(c.req.query("siteId"));
      const sites = await gcStates(deps.storage.sql, siteId);
      return c.json({ modes: describeGcModes(modes), sites }, 200, NO_STORE);
    })
    .post("/gc", async (c) => {
      const modes = modesOf(deps);
      if ("error" in modes) return c.json(invalid(modes.error), 503, NO_STORE);
      const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
      if (!b || typeof b !== "object") throw badRequest("a JSON body { siteId?, dryRun? }");
      const siteId = siteIdOf(b.siteId);
      const dryRun = b.dryRun === true;
      const started = Date.now();
      const r = await runGc({
        sql: deps.storage.sql,
        blobs: deps.storage.blobs,
        modes: dryRun ? reportOnly(modes) : modes,
        budget: deps.gc?.paid ? GC_BUDGETS.paid : GC_BUDGETS.free,
        siteId,
      });
      if (r.siteId && r.report && !dryRun)
        await c.get("audit")?.record({
          at: new Date().toISOString(),
          actor: OPERATOR_ACTOR,
          siteId: r.siteId,
          tool: "gc.sweep",
          decision: "allow",
          outcome: "ok",
          input: { via: "deploy-token", modes: r.report.modes, more: r.more },
          reason: "retention sweep run by the operator",
          durationMs: Date.now() - started,
        });
      return c.json(
        {
          siteId: r.siteId ?? null,
          more: r.more,
          ...(r.busy ? { busy: true } : {}),
          dryRun,
          report: r.report ?? null,
        },
        202,
        NO_STORE,
      );
    })
    .post("/gc/move-bodies", async (c) => {
      const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
      if (!b || typeof b !== "object") throw badRequest("a JSON body { siteId, dryRun?, from? }");
      const siteId = siteIdOf(b.siteId);
      if (!siteId) throw badRequest("siteId: a site id");
      const dryRun = b.dryRun === true;
      const from = fromOf(b.from);
      const started = Date.now();
      const r = await moveBodies({
        sql: deps.storage.sql,
        blobs: deps.storage.blobs,
        siteId,
        budget: deps.gc?.paid ? MOVE_BODIES_BUDGETS.paid : MOVE_BODIES_BUDGETS.free,
        dryRun,
        ...(dryRun && from ? { from } : {}),
      });
      if (!dryRun && r.run.copied > 0)
        await c.get("audit")?.record({
          at: new Date().toISOString(),
          actor: OPERATOR_ACTOR,
          siteId,
          tool: "gc.move_bodies",
          decision: "allow",
          outcome: "ok",
          input: { via: "deploy-token", copied: r.run.copied, more: r.more },
          reason: "old node bodies copied under the site key by the operator",
          durationMs: Date.now() - started,
        });
      return c.json(r, 202, NO_STORE);
    });
}
