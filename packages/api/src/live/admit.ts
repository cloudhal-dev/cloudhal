/**
 * What the `/live` routes decide before a room sees anyone (RFC-0058 §2, phase A5): the node
 * belongs to the site (tenant isolation, 404 otherwise), the person's live actor (never an
 * email), edit or view access, and the join token's key.
 */
import { holds } from "@cloudhal/agent-runtime";
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  actorColor,
  isLiveActor,
  type LiveAccess,
  type LiveRole,
  liveKey,
} from "@cloudhal/core-ts/live";
import { callerRole, plainLabel } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";
import type { Env } from "../context.ts";
import { apiError, notFound } from "../errors.ts";
import type { LiveNodeKind, LiveRoomRef } from "./hub.ts";

const KINDS: ReadonlySet<string> = new Set(["entry", "page", "menu", "term", "site"]);
const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
/** A connection id as the API mints it (`crypto.randomUUID()`). */
const CONN = /^[0-9a-f-]{36}$/;

export const isConnId = (value: string | undefined): value is string =>
  value !== undefined && CONN.test(value);

/** The room of `kind`/`nodeId` when that node is the site's; 404 for anything else. */
export async function requireNode(
  c: Context<Env>,
  siteId: string,
  kind: string,
  nodeId: string,
): Promise<LiveRoomRef> {
  if (!KINDS.has(kind) || !ID.test(nodeId)) throw notFound("node not found");
  const store = c.get("store");
  const owner = await siteOfNode(store, kind as LiveNodeKind, nodeId, siteId);
  if (owner !== siteId) throw notFound(`${kind} not found`);
  return { siteId, kind: kind as LiveNodeKind, nodeId };
}

async function siteOfNode(
  store: Env["Variables"]["store"],
  kind: LiveNodeKind,
  id: string,
  siteId: string,
): Promise<string | undefined> {
  switch (kind) {
    case "entry":
      return (await store.getContentEntry(id))?.siteId;
    case "page":
      return (await store.getPage(id))?.siteId;
    case "menu":
      return (await store.getMenu(id))?.siteId;
    case "term":
      return (await store.getTerm(id))?.siteId;
    case "site":
      return id === siteId ? siteId : undefined;
  }
}

/**
 * The signed-in person as rooms show them: name, a colour fixed per id, the `studio` channel.
 * Agents never reach here (their keys are refused on REST); 401 without a person.
 */
export function personActor(c: Context<Env>): LiveActor {
  const actor = c.get("actor");
  if (actor?.kind !== "human")
    throw apiError(401, "unauthorized", "live rooms are for signed-in people");
  const person = c.get("principal")?.person;
  const name = plainLabel(actor.name ?? person?.name ?? "", 200) || actor.id;
  const live: LiveActor = {
    kind: "human",
    id: actor.id,
    name,
    color: actorColor(actor.id),
    client: "studio",
  };
  if (!isLiveActor(live)) throw apiError(403, "live_actor_invalid", "this account cannot join");
  return live;
}

/**
 * Edit or view (§2's admission): edit with full `content:write`. People holding only an own
 * variant view in phase A, where every client frame is a viewer's too; claims (phase B) decide
 * finer writes per node.
 */
export function accessOf(c: Context<Env>): LiveAccess {
  const principal = c.get("principal");
  return principal && holds(principal.scopes, "content:write") ? "edit" : "view";
}

/**
 * The person's role on this site (`forSite` already applied it to the principal), for phase B's
 * claim rules: exclusive claims and takeover need editor or above. A server without a membership
 * source (local Studio) has no roles: whoever holds `content:write` counts as an editor there.
 * The same rule as the MCP tools' (`callerRole`).
 */
export const roleOf = (c: Context<Env>): LiveRole | undefined => callerRole(c.get("principal"));

/** The person holds `forms:write` (RFC-0053 §6): their page patches in a room may change a Form. */
export const formsWriteOf = (c: Context<Env>): boolean => {
  const principal = c.get("principal");
  return principal !== undefined && holds(principal.scopes, "forms:write");
};

/** This process's join key when the deployment passed no secret (Node: rooms are in-process). */
let processSecret: Uint8Array | undefined;

/** The join token key: from the session secret when the deployment passes one. */
export function joinKey(secret: string | Uint8Array | undefined): Promise<CryptoKey> {
  if (secret) return liveKey(secret, "join");
  processSecret ??= crypto.getRandomValues(new Uint8Array(32));
  return liveKey(processSecret, "join");
}
