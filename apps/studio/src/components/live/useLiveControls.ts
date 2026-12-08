/**
 * Phase B's controls in the editors (RFC-0058 §6, §6a.5; phase B6): Stop a run, Take over or
 * Release a claim, and steer the work board (reorder, cancel, take an item). Stop, Take over and
 * the board go through REST (`api.live`), whose answers say what failed; Release is the room's
 * `release` frame. What changed comes back as the room's deltas, so nothing here keeps state; the
 * room's notices and refusals for this person become toasts (`useLiveNotices`).
 */
import type { LiveWorkItem } from "@cloudhal/core-contracts";
import { useMutation } from "@tanstack/react-query";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { apiErrorText } from "../../lib/api-errors.ts";
import { moveChanges } from "../../lib/live-coord.ts";
import { type LiveRoomState, useLiveEvents } from "../../lib/use-live.ts";
import { useToast } from "../Toast.ts";

type Room = Pick<LiveRoomState, "siteId" | "node">;

const nodeOf = (room: Room) => {
  if (!room.node) throw new Error("no live room");
  return room.node;
};

/** Stop a run and its child runs (the dialog shows a failure itself). */
export function useStopRun(room: Room) {
  const t = useT("presence");
  const toast = useToast();
  return useMutation({
    mutationFn: (runId: string) => api.live.stopRun(room.siteId, runId),
    onSuccess: ({ runIds }) =>
      toast.success(t("presence.runs.stopped", { count: Math.max(1, runIds.length) })),
  });
}

/** Take over someone's claim (editors and above). */
export function useTakeOver(room: Room) {
  const t = useT("presence");
  const toast = useToast();
  return useMutation({
    mutationFn: (claimId: string) => api.live.takeOver(room.siteId, nodeOf(room), claimId),
    onSuccess: () => toast.success(t("presence.claims.taken")),
    onError: (error) => toast.error(t("presence.claims.failed"), apiErrorText(t, error)),
  });
}

type WorkAction =
  | { kind: "move"; item: LiveWorkItem; dir: "up" | "down"; items: readonly LiveWorkItem[] }
  | { kind: "cancel"; item: LiveWorkItem }
  | { kind: "take"; item: LiveWorkItem };

/** Reorder, cancel or take a work item; one action at a time. */
export function useWorkAction(room: Room) {
  const t = useT("presence");
  const toast = useToast();
  return useMutation({
    mutationFn: async (action: WorkAction) => {
      const node = nodeOf(room);
      if (action.kind === "take") {
        await api.live.takeWork(room.siteId, node, action.item.id);
        return action;
      }
      if (action.kind === "cancel") {
        await api.live.updateWork(room.siteId, node, action.item.id, { state: "abandoned" });
        return action;
      }
      // A move swaps the item with its neighbour: two changes, one after the other.
      for (const change of moveChanges(action.items, action.item.id, action.dir))
        await api.live.updateWork(room.siteId, node, change.id, { order: change.order });
      return action;
    },
    onSuccess: (action) => {
      if (action.kind === "take") toast.success(t("presence.work.taken"));
    },
    onError: (error) => toast.error(t("presence.work.failed"), apiErrorText(t, error)),
  });
}

/** The room's notices and refusals for this person, as toasts. */
export function useLiveNotices(room: Pick<LiveRoomState, "onEvent">): void {
  const t = useT("presence");
  const toast = useToast();
  useLiveEvents(room, (event) => {
    if (event.kind === "rejected") {
      // A code this Studio does not know yet reads as the message's `other` sentence.
      const code = event.code as Parameters<typeof t<"presence.rejected">>[1]["code"];
      toast.error(t("presence.rejectedTitle"), t("presence.rejected", { code }));
      return;
    }
    const name = event.by?.name ?? "";
    toast.notice({
      id: `live-${event.code}-${event.claimId ?? event.runId ?? ""}`,
      title: t(`presence.notices.${event.code}`, { name }),
      tone: event.code === "taken_over" || event.code === "run_stopped" ? "warning" : "info",
    });
  });
}
