/**
 * Phase B's words and gates in the editors (RFC-0058 §6, §8; phase B6): where a claim or work item
 * is ("Section 3", "Field title"), who may Stop or Take over, and whether the room coordinates.
 * Gating is cosmetic (RFC-0005 I16): the server decides, so anything not known to be denied reads
 * as allowed.
 */
import type { LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import { liveAtLeast, type Me } from "../../lib/api.ts";
import { rank } from "../../lib/roles.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import type { PresenceT } from "./usePresenceWords.ts";

const SECTION = /^\/sections\/(\d{1,4})(?:\/|$)/;

/** One locator in words: a page section by its place, a field by its name, a body block. */
function placeOf(t: PresenceT, at: LiveLocator): string {
  const section = at.pointer ? SECTION.exec(at.pointer) : null;
  if (section) return t("presence.claims.section", { n: Number(section[1]) + 1 });
  if (at.field) return t("presence.claims.field", { field: at.field });
  if (at.block) return t("presence.claims.block");
  return t("presence.claims.node");
}

/** A scope in words: its first place, and how many more. */
export function scopeText(t: PresenceT, scope: readonly LiveLocator[]): string {
  const [first, ...rest] = scope;
  const place = first ? placeOf(t, first) : t("presence.claims.node");
  return rest.length === 0
    ? place
    : t("presence.claims.andMore", { first: place, count: rest.length });
}

/** Editors and above (Take over, Stop any run); unknown roles read as allowed. */
export function editorOrAbove(me: Me | undefined): boolean {
  const role = me?.role;
  return !role || rank(role) >= rank("editor");
}

/** Stop: the run's own person, or editors and above (§6). */
export function mayStop(me: Me | undefined, agents: readonly LivePresence[]): boolean {
  if (editorOrAbove(me)) return true;
  const self = me?.actor.id;
  return self !== undefined && agents.some((p) => p.actor.principal?.id === self);
}

/**
 * Whether the room coordinates (claims, Stop, the work board): the site is at `coordination` or
 * above (phase D's `bodies` includes it).
 */
export const coordinating = (room: Pick<LiveRoomState, "level" | "status">): boolean =>
  liveAtLeast(room.level, "coordination") &&
  (room.status === "live" || room.status === "reconnecting" || room.status === "offline");
