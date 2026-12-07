/**
 * RFC-0058 §6a.1: the resources an agent may listen to with `subscriptions/listen`.
 *
 *     cloudhal://sites/{siteId}/activity/{kind}/{nodeId}[?block=…&field=…&pointer=…]
 *
 * `kind` is `entry` (an article) or `page`. Each `block`, `field` or `pointer` query parameter
 * narrows the stream to one more scope (a body block, a field such as `title` or
 * `fields.price`, or a JSON Pointer into a page), at most `LISTEN_SCOPES_MAX`; none is the whole
 * node. The same URI reads the node's activity (`resources/read`, like `get_activity`).
 *
 * The parser is linear (hard rule 13): a length check first, then `indexOf` and `split`; every
 * locator is checked against the `live-frame` contract.
 */
import { isValid, type LiveLocator } from "@cloudhal/core-contracts";
import { LISTEN_SCOPES_MAX } from "@cloudhal/core-ts/live";
import type { LiveNode } from "./live.ts";

export const ACTIVITY_PREFIX = "cloudhal://sites/";
/**
 * The URI template, as `resources/templates/list` shows it. The scope query is left out: the
 * SDK's matcher (2.4.0) does not match `{?…}` forms, so `{nodeId}` takes the query with it and
 * `parseActivityUri` reads the whole URI again.
 */
export const ACTIVITY_TEMPLATE = "cloudhal://sites/{siteId}/activity/{kind}/{nodeId}";
/** The longest URI read (a few pointers of 1 KiB, encoded, fit). */
const MAX_URI = 8 * 1024;
const KINDS: ReadonlySet<string> = new Set(["entry", "page"]);
const SCOPE_KEYS: ReadonlySet<string> = new Set(["block", "field", "pointer"]);
const EPOCH = "1970-01-01T00:00:00.000Z";
const CHECK_ACTOR = { kind: "agent", id: "agent_uricheck", name: "uri", color: "#000000" };

/** One listen target. */
export interface ActivityTarget {
  /** The URI as the client sent it (events are published under it, verbatim). */
  uri: string;
  siteId: string;
  node: LiveNode;
  /** The scopes; none is the whole node. */
  scopes: LiveLocator[];
}

export type ParsedActivity = { ok: true; target: ActivityTarget } | { ok: false; problem: string };

const bad = (problem: string): ParsedActivity => ({ ok: false, problem });

/** True when `at` would be a locator of the contract. */
function isLocator(at: LiveLocator): boolean {
  return isValid("live-frame", {
    schemaVersion: 1,
    kind: "presenceDelta",
    seq: 0,
    upsert: [{ actor: CHECK_ACTOR, at, activity: "viewing", since: EPOCH }],
    remove: [],
  });
}

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

/** The scope locators of a query string, or a problem. */
function scopesOf(
  query: string,
  base: Pick<LiveLocator, "siteId" | "node">,
): LiveLocator[] | string {
  if (query === "") return [];
  const parts = query.split("&");
  if (parts.length > LISTEN_SCOPES_MAX)
    return `at most ${LISTEN_SCOPES_MAX} scopes (block, field or pointer) per URI`;
  const scopes: LiveLocator[] = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? undefined : decode(part.slice(eq + 1));
    if (!SCOPE_KEYS.has(key)) return `unknown query parameter "${key.slice(0, 40)}"`;
    if (value === undefined) return `${key} needs a value`;
    const at: LiveLocator = { siteId: base.siteId, node: { ...base.node } };
    if (key === "block") at.block = value;
    else if (key === "field") at.field = value;
    else at.pointer = value;
    if (!isLocator(at)) return `${key}=${value.slice(0, 60)} is not a ${key} of the node`;
    scopes.push(at);
  }
  return scopes;
}

/** Reads an activity URI; a problem names what is wrong, for the client. */
export function parseActivityUri(uri: string): ParsedActivity {
  if (uri.length > MAX_URI) return bad("the URI is too long");
  if (!uri.startsWith(ACTIVITY_PREFIX))
    return bad(`only ${ACTIVITY_PREFIX}{siteId}/activity/{kind}/{nodeId} can be listened to`);
  const rest = uri.slice(ACTIVITY_PREFIX.length);
  const q = rest.indexOf("?");
  const path = q < 0 ? rest : rest.slice(0, q);
  const query = q < 0 ? "" : rest.slice(q + 1);
  const [siteId, word, kind, nodeId, extra] = path.split("/");
  if (extra !== undefined || word !== "activity" || !siteId || !kind || !nodeId)
    return bad("the URI is cloudhal://sites/{siteId}/activity/{kind}/{nodeId}");
  if (!KINDS.has(kind)) return bad("kind is entry or page");
  const node = { kind: kind as LiveNode["kind"], id: nodeId };
  if (!isLocator({ siteId, node })) return bad("siteId and nodeId are ids such as site_01HZX8K3Q9");
  const scopes = scopesOf(query, { siteId, node });
  if (typeof scopes === "string") return bad(scopes);
  return { ok: true, target: { uri, siteId, node, scopes } };
}

/** The URI of a node's activity (for replies and docs). */
export const activityUri = (siteId: string, node: LiveNode): string =>
  `${ACTIVITY_PREFIX}${siteId}/activity/${node.kind}/${node.id}`;
