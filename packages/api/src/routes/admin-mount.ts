/**
 * Mounts `/api/admin` behind the deploy token. A deploy token shorter than 32 characters (an owner
 * who edited CLOUDHAL_DEPLOY_TOKEN instead of CLOUDHAL_SETUP_TOKEN) switches off only the admin
 * routes: the rest of the API, sign-in included, keeps working and `/api/health` names the problem.
 */
import type { Hono } from "hono";
import type { ApiDeps, Env } from "../context.ts";
import { ExportGrants } from "../export-grants.ts";
import { adminRoutes } from "./admin.ts";
import { commandExportGrants, siteExportGrants } from "./export-grants.ts";

export const MIN_DEPLOY_TOKEN_LENGTH = 32;

/** Health problems the admin mount found; empty when the admin routes are served or not wanted. */
export type AdminProblem = "deploy_token_invalid";

/**
 * RFC-0064: whether the Owner can approve a copy for `cloudhal pull` here; `/api/health` says it. It
 * needs accounts and the operator's export routes.
 */
export function takesExportGrants(deps: ApiDeps): boolean {
  const served = (deps.admin?.deployToken.length ?? 0) >= MIN_DEPLOY_TOKEN_LENGTH;
  return served && Boolean(deps.staff) && !deps.playground;
}

function mountExportGrants(app: Hono<Env>, deps: ApiDeps): ExportGrants | undefined {
  if (!deps.admin || !deps.staff || !takesExportGrants(deps)) return undefined;
  const grants = new ExportGrants(deps.admin.storage.sql, deps.staff);
  app.route("/api/sites/:siteId/export-grants", siteExportGrants(grants));
  app.route("/api/export-grants", commandExportGrants(grants));
  return grants;
}

export function mountAdmin(app: Hono<Env>, deps: ApiDeps): AdminProblem[] {
  if (!deps.admin) return [];
  const { deployToken, storage, gc, bundleLimits, pageLimits } = deps.admin;
  if (deployToken.length >= MIN_DEPLOY_TOKEN_LENGTH) {
    app.route(
      "/api/admin",
      adminRoutes(deployToken, {
        storage,
        exportGrants: mountExportGrants(app, deps),
        aiTransport: deps.ai?.transport,
        render: deps.mcp?.render,
        gc,
        bundleLimits,
        pageLimits,
        passkeys: deps.passkeys,
        mail: Boolean(deps.mail),
      }),
    );
    return [];
  }
  console.error(
    `cloudhal: CLOUDHAL_DEPLOY_TOKEN is shorter than ${MIN_DEPLOY_TOKEN_LENGTH} characters; /api/admin is disabled ` +
      "(push, pull, owner transfer). Do not edit CLOUDHAL_DEPLOY_TOKEN; deploy again to set it " +
      "(Workers Builds: retry the build). The owner setup token is CLOUDHAL_SETUP_TOKEN.",
  );
  app.all("/api/admin/*", (c) =>
    c.json(
      {
        error: "deploy_token_invalid",
        message: `CLOUDHAL_DEPLOY_TOKEN must be at least ${MIN_DEPLOY_TOKEN_LENGTH} characters; admin endpoints are disabled`,
      },
      503,
    ),
  );
  return ["deploy_token_invalid"];
}
