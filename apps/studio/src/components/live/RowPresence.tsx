/**
 * A list row's live presence (RFC-0058 §8): a small stack of who else is on that page or entry,
 * from the site's lobby. Nothing while nobody else is there or live is off.
 */
import type { LiveNodeKind } from "@cloudhal/core-contracts";
import { PresenceStack } from "@cloudhal/ui";
import { byActor, others } from "../../lib/live-presence.ts";
import { useNodePresence } from "../../lib/use-live.ts";
import { useMe } from "../useMe.ts";
import { usePresenceWords } from "./usePresenceWords.ts";

export function RowPresence({
  siteId,
  kind,
  nodeId,
}: {
  siteId: string;
  kind: LiveNodeKind;
  nodeId: string;
}) {
  const self = useMe().data?.actor.id;
  const entries = others(useNodePresence(siteId, kind, nodeId), self);
  // Until Studio knows who is looking, it cannot leave them out: draw nobody.
  if (self === undefined || entries.length === 0) return null;
  return <RowStack entries={byActor(entries)} />;
}

function RowStack({ entries }: { entries: ReturnType<typeof byActor> }) {
  const { t, members, more } = usePresenceWords();
  return (
    <PresenceStack
      size="sm"
      max={3}
      label={t("presence.rowHere")}
      members={members(entries)}
      more={more}
    />
  );
}
