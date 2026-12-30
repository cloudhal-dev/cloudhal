/**
 * RFC-0064 §2 (#1007): the Owner approves a copy of a site for `cloudhal pull`.
 *
 * - `POST   /api/sites/:siteId/export-grants` ← {challenge} → {id, code, expiresAt}: the Owner, with
 *   a sign-in from the last 15 minutes (`FRESH_ROUTES`); Studio hands the code to the command
 * - `GET    /api/sites/:siteId/export-grants` → {grants}: their approvals that have not ended
 * - `DELETE /api/sites/:siteId/export-grants/:grantId` → 204: Stop; needs no recent sign-in, as it
 *   only takes power away
 * - `POST   /api/export-grants/redeem` ← {code, verifier} → {token, expiresAt, siteId, approvedBy}:
 *   the command, which has no session. The two are the credential, once; one answer (400
 *   `invalid_export_code`) for every way they can be wrong
 * - `DELETE /api/export-grants/current`, `Bearer <token>` → 204: the command is done
 *
 * Audit rows, with ids only: `export.approve`, `export.start` and `export.end`. The last two are
 * the approving person's when the command makes them (`by: "command"`).
 */
import type { Actor } from "@cloudhal/core-contracts";
import { type Context, Hono } from "hono";
import { actorIdForUser } from "../auth.ts";
import type { Env } from "../context.ts";
import { apiError, badRequest } from "../errors.ts";
import { type ExportGrant, type ExportGrants, isChallenge } from "../export-grants.ts";
import { param } from "../params.ts";
import { jsonBody, limitPublic } from "../tokens.ts";
import { NO_STORE } from "./admin/shared.ts";
import { me } from "./members.ts";

/** Every command prints it with the 401. */
export const EXPORT_ENDED =
  "this approval has ended: run the command again to ask for a new one. What it has already downloaded is kept.";

/** The `Authorization: Bearer` value, or "". */
export const bearerOf = (c: Context<Env>): string =>
  c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";

async function record(
  c: Context<Env>,
  row: { tool: string; siteId: string; actor: Actor; input: Record<string, unknown> },
): Promise<void> {
  const at = c.get("now")().toISOString();
  await c.get("audit")?.record({ at, decision: "allow", outcome: "ok", ...row });
}

const personOf = ({ person }: ExportGrant): Actor => ({
  kind: "human",
  id: actorIdForUser(person.userId),
  name: person.name,
});

/** The Owner's side, under `/api/sites/:siteId/export-grants`. */
export function siteExportGrants(grants: ExportGrants): Hono<Env> {
  return new Hono<Env>()
    .post("/", async (c) => {
      const { person, actor } = me(c);
      const siteId = param(c, "siteId");
      const { challenge } = await jsonBody(c);
      if (!isChallenge(challenge))
        throw badRequest("challenge must be the base64url SHA-256 of the command's verifier");
      if (!(await c.get("store").getSite(siteId)))
        throw apiError(404, "not_found", "site not found");
      const made = await grants.approve({
        siteId,
        userId: person.userId,
        challenge,
        now: c.get("now")(),
      });
      await record(c, { tool: "export.approve", siteId, actor, input: { grantId: made.id } });
      return c.json(made, 201, NO_STORE);
    })
    .get("/", async (c) => {
      const { person } = me(c);
      const now = c.get("now")();
      return c.json({ grants: await grants.running(param(c, "siteId"), person.userId, now) });
    })
    .delete("/:grantId", async (c) => {
      const { actor } = me(c);
      const [siteId, grantId] = [param(c, "siteId"), param(c, "grantId")];
      if (!(await grants.end(siteId, grantId, c.get("now")())))
        throw apiError(404, "not_found", "no such copy is running");
      const input = { grantId, by: "person" };
      await record(c, { tool: "export.end", siteId, actor, input });
      return c.body(null, 204);
    });
}

/** The command's side, under `/api/export-grants`. */
export function commandExportGrants(grants: ExportGrants): Hono<Env> {
  return new Hono<Env>()
    .post("/redeem", async (c) => {
      await limitPublic(c, "export-redeem");
      const { code, verifier } = await jsonBody(c);
      const issued = await grants.redeem(code, verifier, c.get("now")());
      if (!issued)
        throw apiError(
          400,
          "invalid_export_code",
          "this approval was already used, has expired or belongs to another command: run the command again",
        );
      const { grant, token, expiresAt } = issued;
      const { siteId } = grant;
      const input = { grantId: grant.id, by: "command" };
      await record(c, { tool: "export.start", siteId, actor: personOf(grant), input });
      return c.json({ token, expiresAt, siteId, approvedBy: grant.person.name }, 200, NO_STORE);
    })
    .delete("/current", async (c) => {
      const now = c.get("now")();
      const grant = await grants.verify(bearerOf(c), now);
      if (!grant || !(await grants.end(grant.siteId, grant.id, now)))
        throw apiError(401, "export_ended", EXPORT_ENDED);
      const input = { grantId: grant.id, by: "command" };
      const { siteId } = grant;
      await record(c, { tool: "export.end", siteId, actor: personOf(grant), input });
      return c.body(null, 204);
    });
}
