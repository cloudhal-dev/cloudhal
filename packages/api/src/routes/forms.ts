/**
 * Reader form settings for people (RFC-0057 §3, §6). Mounted at `/api/sites/:siteId` when the
 * server has `ApiDeps.forms`; every route is `site:settings` in `ROUTE_SCOPES` and answers people
 * only, in every mode: an agent that could list or change a destination would be one call away from
 * sending every reader's answers to an address it controls.
 *
 * - `GET /forms/settings` — the settings (destinations included) and which secrets are stored,
 *   never their values.
 * - `PUT /forms/settings` — CAS on `rev`. A change to the destinations needs a recent sign-in
 *   (`fresh_sign_in_required`); a removed destination's signing secret goes with it. A change to
 *   what pages draw (`enabled`, the protection) purges the site where the server can (`purge`).
 * - `POST /forms/destinations/:destinationId/secret` — a new signing secret, shown once (recent
 *   sign-in too).
 * - `PUT`/`DELETE /forms/settings/secrets/turnstile` — the write-only Turnstile secret.
 * - `POST /forms/test` — **Send a test** (§7): a sample document, never a reader's, to every
 *   destination (or `{destinationId}`), with `Cloudhal-Test: 1`; answers each one's code and
 *   status. A destination whose transport this server lacks answers `no_transport`.
 *
 * Audit rows name destinations by id and provider only, never an address or a secret.
 */
import type { Actor } from "@cloudhal/core-contracts";
import {
  applyFormSettingsInput,
  deliverForm,
  type FormDestination,
  type FormSettings,
  type FormSettingsInput,
  FormsError,
  sampleFormDocument,
  webhookSecretName,
} from "@cloudhal/forms";
import { type Context, Hono } from "hono";
import type { Env, FormsDeps } from "../context.ts";
import { apiError, badRequest, notFound, unauthorized } from "../errors.ts";
import { API_ACTOR, actorOf, requireSite } from "../governance.ts";
import { param } from "../params.ts";

type Json = Record<string, unknown>;

/** How long a sign-in counts as recent for destination changes (RFC-0057, Security). */
export const FRESH_SIGN_IN_MS = 15 * 60_000;

const SETTINGS_KEYS = new Set([
  "enabled",
  "protection",
  "turnstileSiteKey",
  "allowWithoutScript",
  "blockedWords",
  "destinations",
  "rate",
]);

const TURNSTILE = "turnstile";
/** Settings a published page draws (a change purges the site's edge cache). */
const DRAWN = new Set(["enabled", "protection", "turnstileSiteKey", "allowWithoutScript"]);

function deps(c: Context<Env>): FormsDeps {
  const d = c.get("forms");
  if (!d) throw notFound("reader forms are not enabled on this server");
  return d;
}

/**
 * The signed-in person: destinations and secrets are people's, never agents' (RFC-0057 §6). A
 * server without accounts (`cloudhal studio --no-auth`, loopback only) is the one place the route
 * guard lets a request without a principal through: whoever reaches it is the local operator.
 */
function person(c: Context<Env>): Actor {
  const actor = c.get("actor");
  if (!actor) {
    if (c.get("staff")) throw unauthorized();
    return API_ACTOR;
  }
  if (actor.kind !== "human")
    throw apiError(403, "forbidden", "only a person can change where reader posts go");
  return actor;
}

/**
 * RFC-0057 (Security & policy impact): changing where readers' answers go is as sensitive as
 * changing a password, so it needs a sign-in from the last 15 minutes. Servers without accounts
 * (local Studio) have no sign-in to ask for. RFC-0060 asks the same of adding and removing a
 * passkey, with its own `message`.
 */
export function assertFreshSignIn(
  c: Context<Env>,
  message = "changing where reader posts go needs a recent sign-in: sign in again, then retry",
): void {
  if (!c.get("staff")) return;
  const at = c.get("principal")?.signedInAt;
  const age = at === undefined ? Number.NaN : c.get("now")().getTime() - Date.parse(at);
  if (age >= 0 && age <= FRESH_SIGN_IN_MS) return;
  throw apiError(403, "fresh_sign_in_required", message, {
    maxAgeMinutes: FRESH_SIGN_IN_MS / 60_000,
  });
}

/** Forms store errors carry stable codes (`@cloudhal/forms`'s `FormsError`). */
async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof FormsError)) throw e;
    const status = e.code === "not_found" ? 404 : e.code === "conflict" ? 409 : 400;
    throw apiError(status, e.code, e.message);
  }
}

async function body(c: Context<Env>): Promise<Json> {
  const b = (await c.req.json().catch(() => undefined)) as unknown;
  if (!b || typeof b !== "object" || Array.isArray(b))
    throw badRequest("a JSON object is required");
  return b as Json;
}

async function record(c: Context<Env>, siteId: string, tool: string, input: Json): Promise<void> {
  await c.get("audit")?.record({
    at: c.get("now")().toISOString(),
    actor: actorOf(c),
    siteId,
    tool,
    decision: "allow",
    outcome: "ok",
    input,
  });
}

/** Destinations as the audit row names them: id and provider only. */
const named = (list: readonly FormDestination[]) =>
  list.map((d) => ({ id: d.id, provider: d.provider }));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `input` would change the destinations (checked as the store will check them). */
function changesDestinations(current: FormSettings, input: FormSettingsInput): boolean {
  if (input.destinations === undefined) return false;
  try {
    return !same(applyFormSettingsInput(current, input).destinations, current.destinations);
  } catch {
    return true; // the store refuses it with the same error, after the sign-in check
  }
}

/** Which secrets are stored, and when; never a value. */
async function secretsOf(d: FormsDeps, s: FormSettings) {
  const webhooks: Record<string, unknown> = {};
  for (const dst of s.destinations)
    if (dst.provider === "webhook" || dst.provider === "sheet-script")
      webhooks[dst.id] = await d.store.secretInfo(s.siteId, webhookSecretName(dst.id));
  return { turnstile: await d.store.secretInfo(s.siteId, TURNSTILE), webhooks };
}

function keysOf(d: FormsDeps): void {
  if (!d.secrets)
    throw apiError(
      503,
      "forms_key_missing",
      "this deployment has no CLOUDHAL_FORMS_KEY, so form secrets cannot be stored",
    );
}

export const forms = new Hono<Env>()
  .get("/forms/settings", async (c) => {
    const d = deps(c);
    const site = await requireSite(c);
    person(c);
    const settings = await d.store.settings(site.id);
    return c.json({
      settings,
      secrets: await secretsOf(d, settings),
      canStoreSecrets: d.secrets,
    });
  })
  .put("/forms/settings", async (c) => {
    const d = deps(c);
    const site = await requireSite(c);
    const actor = person(c);
    const b = await body(c);
    if (!Number.isInteger(b.rev)) throw badRequest("rev is required (0 before the first save)");
    const unknown = Object.keys(b).filter((k) => k !== "rev" && !SETTINGS_KEYS.has(k));
    if (unknown.length > 0) throw badRequest(`unknown settings: ${unknown.join(", ")}`);
    const { rev, ...input } = b as FormSettingsInput & { rev: number };
    if (changesDestinations(await d.store.settings(site.id), input)) assertFreshSignIn(c);
    const { before, after } = await call(() => d.store.putSettings(site.id, input, rev, actor.id));
    const changed = Object.keys(input).filter(
      (k) => !same((before as unknown as Json)[k], (after as unknown as Json)[k]),
    );
    // A removed destination's signing secret goes with it.
    const kept = new Set(after.destinations.map((x) => x.id));
    for (const gone of before.destinations.filter((x) => !kept.has(x.id)))
      await d.store.deleteSecret(site.id, webhookSecretName(gone.id));
    // Pages draw their Forms from these: enabled fields, the proof the form.1.js module runs.
    const purge = changed.some((k) => DRAWN.has(k)) && d.purgeSite ? "everything" : "none";
    if (purge === "everything") await d.purgeSite?.(site.id);
    await record(c, site.id, "forms.settings", {
      changed,
      rev: after.rev,
      purge,
      ...(changed.includes("destinations") ? { destinations: named(after.destinations) } : {}),
    });
    return c.json({ settings: after, purge });
  })
  .post("/forms/destinations/:destinationId/secret", async (c) => {
    const d = deps(c);
    const site = await requireSite(c);
    const actor = person(c);
    keysOf(d);
    assertFreshSignIn(c);
    const id = param(c, "destinationId");
    const secret = await call(() => d.store.rotateWebhookSecret(site.id, id, actor.id));
    const dst = (await d.store.settings(site.id)).destinations.find((x) => x.id === id);
    await record(c, site.id, "forms.secret", {
      name: webhookSecretName(id),
      action: "rotate",
      ...(dst ? { provider: dst.provider } : {}),
    });
    c.header("cache-control", "no-store");
    return c.json({ destinationId: id, secret });
  })
  .put("/forms/settings/secrets/:name", async (c) => {
    const d = deps(c);
    const site = await requireSite(c);
    const actor = person(c);
    if (param(c, "name") !== TURNSTILE) throw notFound("unknown secret");
    keysOf(d);
    const b = await body(c);
    if (typeof b.value !== "string") throw badRequest("value is required");
    const value = b.value;
    await call(() => d.store.putSecret(site.id, TURNSTILE, value, actor.id));
    await record(c, site.id, "forms.secret", { name: TURNSTILE, action: "set" });
    return c.json({ name: TURNSTILE, ...(await d.store.secretInfo(site.id, TURNSTILE)) });
  })
  .post("/forms/test", async (c) => {
    const d = deps(c);
    const site = await requireSite(c);
    person(c);
    const b = (await c.req.json().catch(() => ({}))) as Json;
    const only = typeof b?.destinationId === "string" ? b.destinationId : undefined;
    const all = (await d.store.settings(site.id)).destinations;
    const list = only === undefined ? all : all.filter((x) => x.id === only);
    if (only !== undefined && list.length === 0) throw notFound("no such destination");
    const now = c.get("now")();
    const results = await deliverForm(
      sampleFormDocument({ siteId: site.id, now, locale: site.defaultLocale }),
      list,
      {
        transports: d.transports ?? {},
        // without the forms key no secret can be opened: a signed destination answers no_secret
        secret: async (name) => (d.secrets ? d.store.readSecret(site.id, name) : null),
        now: () => now,
        test: true,
      },
    );
    await record(c, site.id, "forms.test", {
      results: results.map((r) => ({ destinationId: r.destinationId, code: r.code })),
    });
    c.header("cache-control", "no-store");
    return c.json({ results });
  })
  .delete("/forms/settings/secrets/:name", async (c) => {
    const d = deps(c);
    const site = await requireSite(c);
    person(c);
    if (param(c, "name") !== TURNSTILE) throw notFound("unknown secret");
    const deleted = await d.store.deleteSecret(site.id, TURNSTILE);
    if (deleted) await record(c, site.id, "forms.secret", { name: TURNSTILE, action: "delete" });
    return c.json({ name: TURNSTILE, deleted });
  });
