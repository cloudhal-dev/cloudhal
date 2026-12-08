/**
 * An editor header's live presence (RFC-0058 §8): who else is in the document's room and the
 * connection's state ("Live", "Reconnecting…", "Offline"), and while the site coordinates (phase
 * B6) the room's activity panel (runs with Stop, claims with Release and Take over). The room's
 * notices and refusals for the person show as toasts. Nothing while live is off, unavailable or
 * still connecting, so Studio looks as it did without it.
 */
import { PresenceStack, StatusIndicator, type StatusTone, Tooltip } from "@cloudhal/ui";
import type { LiveStatus } from "../../lib/live-client.ts";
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

export function RoomPresence({ room }: { room: LiveRoomState }) {
  useLiveNotices(room);
  if (!shown(room.status)) return null;
  return <RoomPresenceShown room={room} status={room.status} />;
}

function RoomPresenceShown({ room, status }: { room: LiveRoomState; status: Shown }) {
  const { t, members, more } = usePresenceWords();
  const self = useMe().data?.actor.id;
  // Until Studio knows who is looking, it cannot leave them out: the stack waits.
  const people = self === undefined ? [] : byActor(others(room.presence, self));
  return (
    <span className="flex min-w-0 items-center gap-3" data-live-status={status}>
      <PresenceStack label={t("presence.here")} members={members(people)} more={more} />
      <Tooltip
        content={t(`presence.statusHint.${status}`)}
        render={(props) => <span {...props} className="inline-flex" />}
      >
        <StatusIndicator
          label={t(`presence.status.${status}`)}
          tone={TONE[status]}
          active={status === "reconnecting"}
        />
      </Tooltip>
      <RoomActivity room={room} />
    </span>
  );
}
