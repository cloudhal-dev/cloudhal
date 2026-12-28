/**
 * `GET /accounts/passwordless` (RFC-0060 P7, #947): what the operator's tools ask before a setting
 * that stops passkeys: `cloudhal deploy`, `cloudhal doctor --remote`, the self-host start. Counts,
 * never names: the operator learns that reset links are due, and Studio's Members page says whose.
 *
 * → `{accounts, lockedOut, ownerAtRisk, rpId}`: `rpId` is this Studio's now (`null`: passkeys off).
 * By default for the settings it runs with; `?rpId=<host>` counts for the Studio host about to be
 * deployed (empty: passkeys off), `?mail=0|1` for the mail sender about to be.
 */
import { Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { type AdminDeps, NO_STORE } from "./shared.ts";

/** The longest DNS name. */
const HOST_MAX = 253;

export function accountsAdminRoutes(deps: AdminDeps): Hono<Env> {
  return new Hono<Env>().get("/accounts/passwordless", async (c) => {
    const { passkeys } = deps;
    if (!passkeys || !c.get("staff"))
      return c.json({ error: "not_found", message: "members are not enabled on this server" }, 404);
    const rpId = c.req.query("rpId");
    if (rpId !== undefined && rpId.length > HOST_MAX) throw badRequest("rpId is a host name");
    const mail = c.req.query("mail");
    const summary = await passkeys.passwordlessSummary({
      mail: mail === undefined ? deps.mail === true : mail === "1",
      ...(rpId === undefined ? {} : { rpId: rpId === "" ? null : rpId.toLowerCase() }),
    });
    return c.json({ ...summary, rpId: passkeys.host ?? null }, 200, NO_STORE);
  });
}
