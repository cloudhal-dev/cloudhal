/**
 * The document's work board (RFC-0058 §6a.5, §8; phase B6): an orchestrator's planned items for
 * this page or article, "12 of 40 items done · 23 agents", folded by default. People steer the
 * plan by editing it: move an open item up or down, cancel it, or take a planned one themselves
 * (a soft claim on its scope). Drawn only while the site coordinates and the board has items.
 */
import type { LiveWorkItem } from "@cloudhal/core-contracts";
import {
  Badge,
  Button,
  Collapsible,
  LiveList,
  LiveListRow,
  SectionCard,
  Tooltip,
} from "@cloudhal/ui";
import { ArrowDown, ArrowUp, ListChecks } from "@phosphor-icons/react";
import { useState } from "react";
import { boardOrder, holderOf, workSummary } from "../../lib/live-coord.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { coordinating } from "./live-words.ts";
import { useWorkAction } from "./useLiveControls.ts";
import { type PresenceT, usePresenceWords } from "./usePresenceWords.ts";

const BADGE = {
  planned: "secondary",
  active: "primary",
  done: "success",
  abandoned: "outline",
} as const;

export function WorkBoard({ room }: { room: LiveRoomState }) {
  if (!coordinating(room) || room.workItems.length === 0) return null;
  return <WorkBoardShown room={room} />;
}

function WorkBoardShown({ room }: { room: LiveRoomState }) {
  const { t } = usePresenceWords();
  const [open, setOpen] = useState(false);
  const action = useWorkAction(room);
  const items = boardOrder(room.workItems);
  const openItems = items.filter((i) => i.state === "planned" || i.state === "active");
  const summary = workSummary(items, room.presence);
  const claims = new Map(room.claims.map((c) => [c.id, c]));
  const canEdit = room.access !== "view";
  return (
    <SectionCard
      title={t("presence.work.title")}
      icon={<ListChecks size={16} />}
      description={t("presence.work.summary", summary)}
    >
      <Collapsible.Root open={open} onOpenChange={setOpen}>
        <Collapsible.DefaultTrigger>{t("presence.work.show")}</Collapsible.DefaultTrigger>
        <Collapsible.DefaultPanel>
          <LiveList label={t("presence.work.list")}>
            {items.map((item) => {
              const place = openItems.indexOf(item);
              const holder = holderOf(item, claims);
              const busy = action.isPending && action.variables?.item.id === item.id;
              return (
                <LiveListRow
                  key={item.id}
                  data-work-item={item.id}
                  data-work-state={item.state}
                  lead={
                    <Badge variant={BADGE[item.state]}>
                      {t(`presence.work.state.${item.state}`)}
                    </Badge>
                  }
                  title={item.intent}
                  detail={
                    holder
                      ? t("presence.work.heldBy", { name: holder.actor.name })
                      : t("presence.work.plannedBy", { name: item.createdBy.name })
                  }
                  actions={
                    canEdit && place >= 0 ? (
                      <ItemActions
                        t={t}
                        item={item}
                        first={place === 0}
                        last={place === openItems.length - 1}
                        busy={busy}
                        disabled={action.isPending}
                        onAction={(kind, dir) =>
                          action.mutate(
                            kind === "move"
                              ? { kind, item, dir: dir ?? "up", items }
                              : { kind, item },
                          )
                        }
                      />
                    ) : undefined
                  }
                />
              );
            })}
          </LiveList>
        </Collapsible.DefaultPanel>
      </Collapsible.Root>
    </SectionCard>
  );
}

/** An open item's buttons: up, down, Take it (planned only), Cancel. */
function ItemActions({
  t,
  item,
  first,
  last,
  busy,
  disabled,
  onAction,
}: {
  t: PresenceT;
  item: LiveWorkItem;
  first: boolean;
  last: boolean;
  busy: boolean;
  disabled: boolean;
  onAction: (kind: "move" | "cancel" | "take", dir?: "up" | "down") => void;
}) {
  const intent = item.intent;
  return (
    <>
      <Tooltip content={t("presence.work.moveUp")}>
        <Button
          variant="ghost"
          size="sm"
          shape="square"
          icon={<ArrowUp size={16} />}
          aria-label={t("presence.work.moveUpLabel", { intent })}
          disabled={disabled || first}
          onClick={() => onAction("move", "up")}
        />
      </Tooltip>
      <Tooltip content={t("presence.work.moveDown")}>
        <Button
          variant="ghost"
          size="sm"
          shape="square"
          icon={<ArrowDown size={16} />}
          aria-label={t("presence.work.moveDownLabel", { intent })}
          disabled={disabled || last}
          onClick={() => onAction("move", "down")}
        />
      </Tooltip>
      {item.state === "planned" && (
        <Button
          variant="secondary"
          size="sm"
          loading={busy}
          aria-label={t("presence.work.takeLabel", { intent })}
          disabled={disabled}
          onClick={() => onAction("take")}
        >
          {t("presence.work.take")}
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("presence.work.cancelLabel", { intent })}
        disabled={disabled}
        onClick={() => onAction("cancel")}
      >
        {t("presence.work.cancel")}
      </Button>
    </>
  );
}
