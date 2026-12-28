import { ApprovalDialog } from "@cloudhal/ui";
import { useT } from "../i18n/index.tsx";
import { snapshotName } from "../lib/snapshots.ts";
import { RollbackTarget } from "./FoldedSnapshots.tsx";
import { PublishForms } from "./FormCollects.tsx";
import type { PendingAction } from "./useSnapshotAction.ts";
import { useSnapshotHeader } from "./useSnapshots.ts";

/** The snapshot that goes live: for a folded one, the one it went into. */
function goesLive(pending: PendingAction | undefined): string | undefined {
  if (!pending || pending.kind === "create") return undefined;
  if (pending.kind === "publish") return pending.snapshot.id;
  return pending.into ?? pending.snapshot.id;
}

/**
 * The approval publishing, rolling back and snapshot-and-publish pass, with what the reader Forms
 * going live collect (RFC-0053 §6). Rolling back to a folded snapshot names the one the live site
 * really goes to, and waits until that one is on screen (RFC-0059 §4.4).
 */
export function SnapshotActionDialog({
  siteId,
  pending,
  request,
  busy,
  onClose,
  onConfirm,
}: {
  siteId: string;
  pending: PendingAction | undefined;
  request: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (pending: PendingAction) => void;
}) {
  const t = useT("history");
  const rollback = pending?.kind === "rollback" ? pending : undefined;
  const into = rollback?.into;
  const target = useSnapshotHeader(siteId, into).data;
  const description = () => {
    if (!pending) return undefined;
    if (into && rollback)
      return t("history.rollback.description", { name: snapshotName(rollback.snapshot) });
    if (!rollback && request) return t("publishing.requestDescription");
    if (pending.kind === "create") return t("snapshots.createDescription");
    return t("snapshots.becomesLive", { name: snapshotName(pending.snapshot) });
  };
  const title = () => {
    if (into) return t("history.rollback.title");
    if (rollback) return t("snapshots.rollbackTitle");
    return request ? t("publishing.requestTitle") : t("snapshots.publishTitle");
  };
  return (
    <ApprovalDialog
      open={pending !== undefined}
      onOpenChange={(o) => !o && onClose()}
      title={title()}
      description={description()}
      confirmLabel={
        rollback
          ? t("common.rollBack")
          : request
            ? t("publishing.sendRequest")
            : t("common.publish")
      }
      cancelLabel={t("common.cancel")}
      destructive={rollback !== undefined}
      busy={busy}
      confirmDisabled={into !== undefined && !target}
      onConfirm={() => pending && onConfirm(pending)}
    >
      {into && <RollbackTarget siteId={siteId} into={into} stale={rollback?.stale === true} />}
      <PublishForms
        siteId={siteId}
        open={pending !== undefined && (pending.kind !== "create" || pending.publish)}
        snapshotId={goesLive(pending)}
      />
    </ApprovalDialog>
  );
}
