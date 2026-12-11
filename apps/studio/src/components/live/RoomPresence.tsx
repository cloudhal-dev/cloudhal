/**
 * An editor header's live presence (RFC-0058 §8): who else is in the document's room and the
 * connection's state ("Live", "Reconnecting…", "Offline"), and while the site coordinates (phase
 * B6) the room's activity panel (runs with Stop, claims with Release and Take over). The room's
 * notices and refusals for the person show as toasts. Nothing while live is off, unavailable or
 * still connecting, so Studio looks as it did without it. While the editor edits through the room
 * (phase C6a, `sync`) the words say that changes are kept while offline, and whether the
 * person's changes are on their way ("Saving…") or stored ("Saved"). With `follow` (the article
 * editor, phase E2; the page editor, phase E3) an agent's chip with somewhere to go is a button
 * that goes there, its words say so or why not, and a polite live region says where the editor
 * went; people's chips stay.
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import {
  type PresenceMember,
  PresenceStack,
  type PresenceStackProps,
  StatusIndicator,
  type StatusTone,
  Text,
  Tooltip,
} from "@cloudhal/ui";
import type { LiveStatus } from "../../lib/live-client.ts";
import type { SyncState } from "../../lib/live-fields.ts";
import { byActor, others } from "../../lib/live-presence.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { useMe } from "../useMe.ts";
import { RoomActivity } from "./RoomActivity.tsx";
import type { FollowChips } from "./useFollow.ts";
import { useLiveNotices } from "./useLiveControls.ts";
import { followMemberOf, type PresenceT, usePresenceWords } from "./usePresenceWords.ts";

type Shown = Extract<LiveStatus, "live" | "reconnecting" | "offline" | "reload">;

const TONE: Record<Shown, StatusTone> = {
  live: "success",
  reconnecting: "warning",
  offline: "neutral",
  reload: "warning",
};

const shown = (status: LiveStatus): status is Shown => status in TONE;

/** The editor's live editing (phase C6a): whether it edits through the room, and how far. */
export interface RoomSync {
  editing: boolean;
  state: SyncState;
}

export function RoomPresence({
  room,
  sync,
  follow,
}: {
  room: LiveRoomState;
  sync?: RoomSync;
  /** Follow (the article editor, phase E2; the page editor, phase E3). */
  follow?: FollowChips;
}) {
  useLiveNotices(room);
  if (!shown(room.status)) return null;
  return <RoomPresenceShown room={room} status={room.status} sync={sync} follow={follow} />;
}

/** The stack's members and controls with Follow on: agents' words, and buttons where they go. */
export function followStack(
  t: PresenceT,
  follow: FollowChips | undefined,
  people: readonly LivePresence[],
  members: readonly PresenceMember[],
): Pick<PresenceStackProps, "members" | "onSelect" | "selectable"> {
  if (!follow?.on) return { members };
  const agents = new Set(people.filter((p) => p.actor.kind !== "human").map((p) => p.actor.id));
  return {
    members: members.map((m) => (agents.has(m.id) ? followMemberOf(t, m, follow.state(m.id)) : m)),
    onSelect: (m) => follow.go(m.id),
    selectable: (m) => agents.has(m.id) && follow.target(m.id) !== undefined,
  };
}

/** Where Follow took the editor, read out politely; a new press is a new node, so it is read again. */
function FollowRegion({ follow }: { follow: FollowChips | undefined }) {
  if (!follow?.on) return null;
  const said = follow.announcement;
  return (
    <span className="sr-only" role="status" data-live-follow>
      {said && <span key={said.nonce}>{said.text}</span>}
    </span>
  );
}

function RoomPresenceShown({
  room,
  status,
  sync,
  follow,
}: {
  room: LiveRoomState;
  status: Shown;
  sync: RoomSync | undefined;
  follow: FollowChips | undefined;
}) {
  const { t, members, more } = usePresenceWords();
  const self = useMe().data?.actor.id;
  // Until Studio knows who is looking, it cannot leave them out: the stack waits.
  const people = self === undefined ? [] : byActor(others(room.presence, self));
  const editing = sync?.editing === true && status !== "reload";
  const label =
    editing && status === "offline"
      ? t("presence.editing.offline")
      : t(`presence.status.${status}`);
  const hint = editing ? t(`presence.editing.hint.${status}`) : t(`presence.statusHint.${status}`);
  return (
    <span className="flex min-w-0 items-center gap-3" data-live-status={status}>
      <PresenceStack
        label={t("presence.here")}
        more={more}
        {...followStack(t, follow, people, members(people))}
      />
      <FollowRegion follow={follow} />
      <Tooltip content={hint} render={(props) => <span {...props} className="inline-flex" />}>
        <StatusIndicator label={label} tone={TONE[status]} active={status === "reconnecting"} />
      </Tooltip>
      {editing && status === "live" && sync.state !== "idle" && (
        <Text
          variant="secondary"
          size="sm"
          as="span"
          aria-live="polite"
          data-live-sync={sync.state}
        >
          {t(`presence.editing.${sync.state}`)}
        </Text>
      )}
      <RoomActivity room={room} follow={follow} />
    </span>
  );
}
