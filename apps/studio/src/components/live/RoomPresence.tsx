/**
 * An editor header's live presence (RFC-0058 §8): who else is in the document's room and the
 * connection's state ("Live", "Reconnecting…", "Offline"), and while the site coordinates (phase
 * B6) the room's activity panel (runs with Stop, claims with Release and Take over). The room's
 * notices and refusals for the person show as toasts. Nothing while live is off, unavailable or
 * still connecting, so Studio looks as it did without it. While the editor edits through the room
 * (phase C6a, `sync`) the words say that changes are kept while offline, and whether the
 * person's changes are on their way ("Saving…") or stored ("Saved").
 */
import { PresenceStack, StatusIndicator, type StatusTone, Text, Tooltip } from "@cloudhal/ui";
import type { LiveStatus } from "../../lib/live-client.ts";
import type { SyncState } from "../../lib/live-fields.ts";
import { byActor, others } from "../../lib/live-presence.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { useMe } from "../useMe.ts";
import { RoomActivity } from "./RoomActivity.tsx";
import { useLiveNotices } from "./useLiveControls.ts";
import { usePresenceWords } from "./usePresenceWords.ts";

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

export function RoomPresence({ room, sync }: { room: LiveRoomState; sync?: RoomSync }) {
  useLiveNotices(room);
  if (!shown(room.status)) return null;
  return <RoomPresenceShown room={room} status={room.status} sync={sync} />;
}

function RoomPresenceShown({
  room,
  status,
  sync,
}: {
  room: LiveRoomState;
  status: Shown;
  sync: RoomSync | undefined;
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
      <PresenceStack label={t("presence.here")} members={members(people)} more={more} />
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
      <RoomActivity room={room} />
    </span>
  );
}
