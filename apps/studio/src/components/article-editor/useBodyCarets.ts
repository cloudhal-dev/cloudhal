/**
 * Others in a live body (RFC-0058 §8, phase D6): the editor's `carets` host from the entry's room.
 * Everyone else the room places in the body (a full caret near the person's viewport, or only the
 * block for the rest) with their colour and the presence words; the person's own caret goes to the
 * room as `{field: "body", block, range}`, and the blocks they can see as `viewport`.
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import type { LiveCaret, LiveCaretsHost } from "@cloudhal/ui/editor";
import { useMemo, useRef } from "react";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { memberOf, usePresenceWords } from "../live/usePresenceWords.ts";

/** Someone in the body as the editor draws them, or nothing when the room places them nowhere. */
export function caretOf(member: ReturnType<typeof memberOf>, p: LivePresence): LiveCaret | null {
  if (p.at.field !== "body" || (p.at.block === undefined && p.at.range === undefined)) return null;
  return {
    ...member,
    name: p.actor.name,
    ...(p.at.block !== undefined ? { block: p.at.block } : {}),
    ...(p.at.range !== undefined ? { range: p.at.range } : {}),
  };
}

export function useBodyCarets(
  room: LiveRoomState,
  self: string | undefined,
  /** The body is live and the person can edit it (a caret then says `editing`). */
  on: boolean,
): LiveCaretsHost | undefined {
  const { t, more } = usePresenceWords();
  const latest = useRef(room);
  latest.current = room;
  const { presence } = room;
  const members = useMemo(() => {
    const out: LiveCaret[] = [];
    for (const p of presence) {
      if (p.actor.id === self) continue;
      const caret = caretOf(memberOf(t, p), p);
      if (caret) out.push(caret);
    }
    return out;
  }, [presence, self, t]);
  const host = useMemo(
    (): LiveCaretsHost => ({
      members,
      report: (at) => latest.current.report({ field: "body", ...at }, "editing"),
      viewport: (v) => latest.current.view(v),
      gutterLabel: t("presence.body.inBlock"),
      more,
    }),
    [members, more, t],
  );
  return on ? host : undefined;
}
