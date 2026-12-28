/**
 * Creating, publishing and rolling back snapshots from the Snapshots screen. A rollback to a
 * folded snapshot (RFC-0059 §4.4) sends the id the person was shown; when the snapshot was folded
 * after the list loaded, nothing happens and the dialog asks again with the real target.
 */
import type { Snapshot } from "@cloudhal/core-contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useT } from "../i18n/index.tsx";
import { ApiRequestError, api, type PublishResult, publishResultOf } from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { foldedInto, foldTarget, isFoldedError, snapshotName } from "../lib/snapshots.ts";
import { useRequestedNotice } from "./Publish.tsx";
import { useToast } from "./Toast.ts";
import { useLiveSiteActions } from "./useLiveSite.ts";
import { approvalsKey } from "./usePendingApprovals.ts";

export type PendingRollback = {
  kind: "rollback";
  snapshot: Snapshot;
  /** For a folded snapshot, the one the dialog names: what confirming agrees to. */
  into?: string | undefined;
  /** The server said it was folded meanwhile. */
  stale?: boolean;
};
export type PendingAction =
  | { kind: "publish"; snapshot: Snapshot }
  | PendingRollback
  | { kind: "create"; publish: boolean; label: string };

type Outcome =
  | { kind: "done"; result?: PublishResult }
  /** Refused: folded into `into` since the list loaded. */
  | { kind: "folded"; pending: PendingRollback }
  /** Refused: folded into the live snapshot, so there is nothing to go back to. */
  | { kind: "foldedLive"; snapshot: Snapshot };

/** Whether the snapshot was folded into what is live now (the API answers that as a plain 400). */
async function isInLive(siteId: string, id: string): Promise<boolean> {
  try {
    const [site, snapshot] = await Promise.all([
      api.sites.get(siteId),
      api.snapshots.get(siteId, id),
    ]);
    const into = foldTarget(snapshot);
    return into !== undefined && into === site.publishedSnapshotId;
  } catch {
    return false;
  }
}

async function rollBack(siteId: string, { snapshot, into }: PendingRollback): Promise<Outcome> {
  try {
    await api.snapshots.rollback(siteId, snapshot.id, into);
    return { kind: "done" };
  } catch (e) {
    const now = foldedInto(e);
    if (now)
      return {
        kind: "folded",
        pending: { kind: "rollback", snapshot, into: now, stale: true },
      };
    if (e instanceof ApiRequestError && e.status === 400 && (await isInLive(siteId, snapshot.id)))
      return { kind: "foldedLive", snapshot };
    throw e;
  }
}

async function run(siteId: string, p: PendingAction): Promise<Outcome> {
  if (p.kind === "rollback") return rollBack(siteId, p);
  if (p.kind === "publish")
    return { kind: "done", result: await api.snapshots.publish(siteId, p.snapshot.id) };
  const created = await api.snapshots.create(siteId, {
    ...(p.label ? { label: p.label } : {}),
    publish: p.publish,
  });
  return p.publish ? { kind: "done", result: publishResultOf(created) } : { kind: "done" };
}

export function useSnapshotAction(
  siteId: string,
  on: {
    /** Shows (or with `undefined` closes) the confirmation. */
    ask: (pending: PendingAction | undefined) => void;
    created: () => void;
  },
) {
  const t = useT("history");
  const qc = useQueryClient();
  const toast = useToast();
  const live = useLiveSiteActions(siteId);
  const requested = useRequestedNotice(siteId);
  return useMutation({
    mutationFn: (p: PendingAction) => run(siteId, p),
    onSuccess: async (outcome, p) => {
      await qc.invalidateQueries({ queryKey: ["snapshots", siteId] });
      if (outcome.kind === "folded") return on.ask(outcome.pending);
      await qc.invalidateQueries({ queryKey: ["site", siteId] });
      on.ask(undefined);
      if (outcome.kind === "foldedLive") {
        toast.notice({
          id: `folded-live-${outcome.snapshot.id}`,
          tone: "info",
          title: t("history.rollback.liveTitle"),
          description: t("history.rollback.live", { name: snapshotName(outcome.snapshot) }),
        });
        return;
      }
      if (p.kind === "create") on.created();
      const { result } = outcome;
      // An Author's publish that includes others' work became a request (202, RFC-0005 §6).
      if (result?.kind === "requested") {
        await qc.invalidateQueries({ queryKey: approvalsKey(siteId) });
        requested(result.request.id);
        return;
      }
      toast.success(
        p.kind === "create"
          ? p.publish
            ? t("snapshots.publishedSnapshot")
            : t("snapshots.created")
          : p.kind === "publish"
            ? t("snapshots.published")
            : t("snapshots.rolledBack"),
        undefined,
        // A publish offers the live site and its link; a rollback the live site.
        p.kind === "rollback" ? live.view : result ? live.viewAndCopy : undefined,
      );
    },
    onError: async (e) => {
      toast.error(t("snapshots.failed"), apiErrorText(t, e));
      // A publish of one that was folded meanwhile can't succeed: show its row as it is now.
      if (!isFoldedError(e)) return;
      on.ask(undefined);
      await qc.invalidateQueries({ queryKey: ["snapshots", siteId] });
    },
  });
}
