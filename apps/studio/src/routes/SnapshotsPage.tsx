import {
  Button,
  Empty,
  Input,
  LayerCard,
  LayerDialog,
  ListToolbar,
  PageLayout,
  Pagination,
  Radio,
  SnapshotTimeline,
  Table,
} from "@cloudhal/ui";
import { Camera, MagnifyingGlass } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { SiteCrumbs } from "../components/Crumbs.tsx";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { FoldedInto } from "../components/FoldedSnapshots.tsx";
import { usePublishMode } from "../components/Publish.tsx";
import { RelativeTime } from "../components/RelativeTime.tsx";
import { SnapshotActionDialog } from "../components/SnapshotActionDialog.tsx";
import { SnapshotDiffDialog } from "../components/SnapshotDiffDialog.tsx";
import { TableSkeleton } from "../components/TableSkeleton.tsx";
import { useGate } from "../components/useMe.ts";
import { usePaging } from "../components/usePaging.ts";
import { type PendingAction, useSnapshotAction } from "../components/useSnapshotAction.ts";
import { useT } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { foldTarget, olderThanLive } from "../lib/snapshots.ts";

type AfterCreate = "keep" | "publish";

/**
 * Site › Snapshots (DESIGN.md §2a): every frozen version of the site, newest first. "Create
 * snapshot" opens a small dialog (label + whether to publish); publishing, rolling back and
 * snapshot-and-publish always pass `ApprovalDialog`. Compare opens the diff (§2i) at `?diff=<id>`.
 * Folded snapshots (RFC-0059 §4.4) say where they went; only a rollback is offered, and it goes there.
 */
export function SnapshotsPage() {
  const t = useT("history");
  const { siteId } = useParams({ from: "/sites/$siteId" });
  const site = useQuery({ queryKey: ["site", siteId], queryFn: () => api.sites.get(siteId) });
  const snapshots = useQuery({
    queryKey: ["snapshots", siteId],
    queryFn: () => api.snapshots.list(siteId),
  });
  const paging = usePaging(
    snapshots.data,
    (s, q, fold) => fold(s.label ?? "").includes(q) || fold(s.id).includes(q),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [after, setAfter] = useState<AfterCreate>("keep");
  const [pending, setPending] = useState<PendingAction | undefined>();
  // Role gating (DESIGN.md §2s): Authors may have to request a publish; Contributors cannot
  // publish and nobody below Editor rolls back. The server decides; this only says so up front.
  const publishing = usePublishMode(siteId);
  const rollbackGate = useGate("rollback");
  const request = publishing.mode === "request";
  // The open diff lives in the URL (`?diff=<id>`) so Activity can link straight to it.
  const navigate = useNavigate();
  const { diff: diffId } = useSearch({ strict: false }) as { diff?: string };
  const setDiff = (id: string | undefined) =>
    navigate({
      to: "/sites/$siteId/snapshots",
      params: { siteId },
      search: id ? { diff: id } : {},
      replace: !id,
    });
  const listed = snapshots.data?.find((s) => s.id === diffId);
  const fetched = useQuery({
    queryKey: ["snapshot", siteId, diffId],
    queryFn: () => api.snapshots.get(siteId, diffId as string),
    enabled: !!diffId && snapshots.isSuccess && !listed,
  });
  const diffSnapshot = diffId ? (listed ?? fetched.data) : undefined;

  const act = useSnapshotAction(siteId, {
    ask: setPending,
    created: () => {
      setCreateOpen(false);
      setLabel("");
      setAfter("keep");
    },
  });

  /** The dialog's primary action: create now, or hand over to the publish confirmation. */
  const submitCreate = () => {
    if (after === "publish") {
      setCreateOpen(false);
      setPending({ kind: "create", publish: true, label: label.trim() });
    } else {
      act.mutate({ kind: "create", publish: false, label: label.trim() });
    }
  };

  const createButton = (
    <Button
      variant="primary"
      icon={<Camera />}
      onClick={() => setCreateOpen(true)}
      data-testid="create-snapshot"
    >
      {t("snapshots.create")}
    </Button>
  );
  const searching = paging.search.trim() !== "";

  return (
    <PageLayout
      crumbs={<SiteCrumbs siteId={siteId} trail={[{ label: t("pageHeaders.snapshots.title") }]} />}
      icon={<Camera size={24} />}
      title={t("pageHeaders.snapshots.title")}
      description={t("pageHeaders.snapshots.description")}
      actions={createButton}
    >
      <ErrorBanner error={snapshots.error ?? act.error ?? fetched.error} />
      <ListToolbar
        search={paging.search}
        onSearch={paging.setSearch}
        placeholder={t("snapshots.search")}
      />
      {snapshots.data?.length === 0 ? (
        <Empty
          icon={<Camera size={48} className="text-kumo-inactive" />}
          title={t("snapshots.empty")}
          description={t("snapshots.emptyDescription")}
          contents={createButton}
        />
      ) : (
        <LayerCard className="overflow-x-auto p-0">
          {snapshots.isPending ? (
            <Table>
              <TableSkeleton columns={6} rows={4} />
            </Table>
          ) : (
            <SnapshotTimeline
              snapshots={paging.pageItems}
              publishedSnapshotId={site.data?.publishedSnapshotId}
              onPublish={(s) => setPending({ kind: "publish", snapshot: s })}
              onRollback={(s) => setPending({ kind: "rollback", snapshot: s, into: foldTarget(s) })}
              publishDisabledReason={publishing.mode === "none" ? publishing.reason : undefined}
              rollbackDisabledReason={rollbackGate.reason}
              onCompare={(s) => setDiff(s.id)}
              isOlderThanLive={olderThanLive(snapshots.data, site.data?.publishedSnapshotId)}
              renderFoldedInto={(into) => (
                <FoldedInto siteId={siteId} into={into} all={snapshots.data} />
              )}
              emptyIcon={<MagnifyingGlass size={48} className="text-kumo-inactive" />}
              renderTime={(iso) => <RelativeTime iso={iso} />}
              labels={{
                empty: searching ? t("snapshots.noMatches") : t("snapshots.empty"),
                emptyDescription: searching
                  ? t("snapshots.noMatchesDescription")
                  : t("snapshots.emptyDescription"),
                live: t("common.live"),
                folded: t("history.mark.badge"),
                foldedReason: t("history.mark.reason"),
                publish: request ? t("publishing.request") : t("common.publish"),
                rollBack: t("common.rollBack"),
                compare: t("snapshots.compare"),
                actions: t("snapshots.actions"),
                columns: {
                  snapshot: t("snapshots.columns.snapshot"),
                  actor: t("snapshots.columns.actor"),
                  changes: t("snapshots.columns.changes"),
                  when: t("snapshots.columns.when"),
                },
                reasons: {
                  manual: t("snapshots.reasons.manual"),
                  agentMutation: t("snapshots.reasons.agentMutation"),
                  publish: t("snapshots.reasons.publish"),
                  rollback: t("snapshots.reasons.rollback"),
                  scheduled: t("snapshots.reasons.scheduled"),
                  import: t("snapshots.reasons.import"),
                },
              }}
            />
          )}
        </LayerCard>
      )}
      {paging.total > paging.perPage && (
        <Pagination
          page={paging.page}
          perPage={paging.perPage}
          totalCount={paging.total}
          setPage={paging.setPage}
        />
      )}
      <LayerDialog.Root
        open={createOpen}
        onOpenChange={setCreateOpen}
        dismissDisabled={act.isPending}
      >
        <LayerDialog.Content size="base" closeLabel={t("common.close")}>
          <LayerDialog.Title>{t("snapshots.createTitle")}</LayerDialog.Title>
          <LayerDialog.Description>{t("snapshots.createIntro")}</LayerDialog.Description>
          <LayerDialog.Body>
            <div className="grid gap-6" data-testid="create-snapshot-dialog">
              <Input
                label={t("snapshots.label")}
                placeholder={t("snapshots.labelPlaceholder")}
                description={t("snapshots.labelDescription")}
                value={label}
                onValueChange={setLabel}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitCreate();
                  }
                }}
                maxLength={200}
                className="w-full"
                autoFocus
              />
              <Radio.Group
                appearance="card"
                legend={t("snapshots.afterCreate")}
                value={after}
                onValueChange={(v) => setAfter(v as AfterCreate)}
              >
                <Radio.Item
                  value="keep"
                  label={t("snapshots.keepOption")}
                  description={t("snapshots.keepOptionDescription")}
                />
                <Radio.Item
                  value="publish"
                  label={request ? t("publishing.requestOption") : t("snapshots.publishOption")}
                  description={
                    publishing.mode === "none"
                      ? (publishing.reason ?? t("snapshots.publishOptionDescription"))
                      : request
                        ? t("publishing.requestOptionDescription")
                        : t("snapshots.publishOptionDescription")
                  }
                  disabled={publishing.mode === "none"}
                />
              </Radio.Group>
            </div>
          </LayerDialog.Body>
          <LayerDialog.Actions dismissLabel={t("common.cancel")}>
            <LayerDialog.Actions.Primary
              onClick={submitCreate}
              loading={act.isPending && pending === undefined}
              data-testid="create-snapshot-submit"
            >
              {after === "publish" ? t("snapshots.continueToPublish") : t("snapshots.create")}
            </LayerDialog.Actions.Primary>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>
      <SnapshotDiffDialog
        siteId={siteId}
        snapshot={diffSnapshot}
        publishedSnapshotId={site.data?.publishedSnapshotId}
        onOpenChange={(o) => !o && setDiff(undefined)}
      />
      <SnapshotActionDialog
        siteId={siteId}
        pending={pending}
        request={request}
        busy={act.isPending}
        onClose={() => setPending(undefined)}
        onConfirm={(p) => act.mutate(p)}
      />
    </PageLayout>
  );
}
