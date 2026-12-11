/**
 * What the `/live` routes decide before a room sees anyone (RFC-0058 §2, phase A5): the node
 * belongs to the site (tenant isolation, 404 otherwise), the person's live actor (never an
 * email), edit or view access (with an own grant for own-only edits, #619), and the join token's
 * key.
 */
import { checkEntryLimit, holds, OwnLimitError } from "@cloudhal/agent-runtime";
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  actorColor,
  isLiveActor,
  type LiveAccess,
  type LiveOwnGrant,
  type LiveRole,
  liveKey,
  ownGrantOf,
} from "@cloudhal/core-ts/live";
import { callerRole, plainLabel } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";
import type { Env } from "../context.ts";
import { apiError, notFound } from "../errors.ts";
import { entryLimit, personOf } from "../own.ts";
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

/** What a join gives: edit or view, and the own grant an own-only edit rests on (#619). */
export interface LiveAdmission {
  access: LiveAccess;
  own?: LiveOwnGrant;
}

const VIEW: LiveAdmission = { access: "view" };

/**
 * Edit or view (§2's admission; RFC-0058 §4, #619): edit with full `content:write`. Without it, a
 * person holding `content:write:own`, or `content:draft:own`, edits an article that REST's entry
 * writer would let them update (`checkEntryLimit`: theirs, and for `draft` never published and
 * still a draft or in review), with the grant the room checks every write against; anything else
 * (pages, menus, terms, the site, someone else's article, a published one under `draft`) views.
 * Without a room (the lobby) only `content:write` edits.
 */
export async function admissionOf(
  c: Context<Env>,
  ref: LiveRoomRef | undefined,
): Promise<LiveAdmission> {
  const principal = c.get("principal");
  if (!principal) return VIEW;
  if (holds(principal.scopes, "content:write")) return { access: "edit" };
  if (ref?.kind !== "entry" || !holds(principal.scopes, "content:draft:own")) return VIEW;
  const limit = entryLimit(principal);
  if (limit?.target !== "entry") return VIEW;
  const entry = await c.get("store").getContentEntry(ref.nodeId);
  if (!entry || entry.siteId !== ref.siteId) return VIEW;
  try {
    await checkEntryLimit({
      limit,
      op: "update",
      person: personOf(c),
      owner: c.get("ownership"),
      stored: entry,
    });
  } catch (e) {
    if (e instanceof OwnLimitError) return VIEW;
    throw e;
  }
  return { access: "edit", own: ownGrantOf({ level: limit.level, author: entry.author }) };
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
