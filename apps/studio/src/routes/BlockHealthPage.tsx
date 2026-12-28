import {
  Banner,
  Button,
  Empty,
  LayerCard,
  ListToolbar,
  PageLayout,
  Pagination,
  Table,
  Text,
} from "@cloudhal/ui";
import { FirstAidKit, Info, Wrench } from "@phosphor-icons/react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useRepairToast } from "../components/BrokenBlocks.tsx";
import { BrokenBlocksBody, BrokenBlocksHeader } from "../components/BrokenBlocksTable.tsx";
import { SiteCrumbs } from "../components/Crumbs.tsx";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { ViewOnlyBanner } from "../components/Gating.tsx";
import { useGate } from "../components/useMe.ts";
import { usePaging } from "../components/usePaging.ts";
import { useT } from "../i18n/index.tsx";
import { blockHealthApi, blockHealthKeys, type RepairResult } from "../lib/api/block-health.ts";

type Version = "draft" | "published";

/** A call repairs at most 50 nodes (of the 100 it reads); a bigger site takes a few rounds. */
const MAX_REPAIR_CALLS = 100;

/** Repairs every page the server pages through, one call per page of nodes, and adds them up. */
async function repairAll(siteId: string): Promise<RepairResult> {
  let cursor: string | undefined;
  let total: RepairResult | undefined;
  for (let i = 0; i < MAX_REPAIR_CALLS; i++) {
    const r = await blockHealthApi.repair(siteId, cursor ? { cursor } : {});
    total = total
      ? {
          ...r,
          repaired: [...total.repaired, ...r.repaired],
          left: [...total.left, ...r.left],
          skipped: [...total.skipped, ...r.skipped],
          written: total.written + r.written,
        }
      : r;
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return total as RepairResult;
}

/**
 * Site › Content › Block health (RFC-0051 §4, DESIGN.md §2): every block the site no longer
 * draws after a theme or catalog change, in the drafts or on the live site, and **Repair**, which
 * fixes what it can in the drafts (one snapshot, never a publish). The server pages by node; the
 * list loads more on request and is searched here.
 */
export function BlockHealthPage() {
  const t = useT("blockHealth");
  const { siteId } = useParams({ from: "/sites/$siteId" });
  const qc = useQueryClient();
  const showResult = useRepairToast();
  const gate = useGate("pages.write");
  const [version, setVersion] = useState<Version>("draft");
  const list = useInfiniteQuery({
    queryKey: [...blockHealthKeys.all(siteId), version],
    queryFn: ({ pageParam }) =>
      blockHealthApi.list(siteId, { state: version, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pages = list.data?.pages ?? [];
  const blocks = pages.flatMap((p) => p.blocks);
  const last = pages.at(-1);
  const scanned = pages.reduce((n, p) => n + p.scanned, 0);
  const paging = usePaging(
    blocks,
    (b, q, fold) => fold(b.title).includes(q) || fold(b.component ?? b.componentId).includes(q),
  );
  const repair = useMutation({
    mutationFn: () => repairAll(siteId),
    onSuccess: async (r) => {
      showResult(r);
      await Promise.all([
        qc.invalidateQueries({ queryKey: blockHealthKeys.all(siteId) }),
        qc.invalidateQueries({ queryKey: ["pages", siteId] }),
        qc.invalidateQueries({ queryKey: ["page", siteId] }),
        qc.invalidateQueries({ queryKey: ["entry", siteId] }),
        qc.invalidateQueries({ queryKey: ["snapshots", siteId] }),
      ]);
    },
  });
  const fixable = blocks.some((b) => b.migratable);
  const disabledReason =
    gate.reason ?? (version === "published" ? t("blockHealth.repairLive") : undefined);
  const repairButton = (
    <Button
      variant="primary"
      icon={<Wrench />}
      loading={repair.isPending}
      disabled={disabledReason !== undefined || !fixable}
      title={disabledReason ?? t("blockHealth.repairHint")}
      onClick={() => repair.mutate()}
      data-testid="repair-all-blocks"
    >
      {t("blockHealth.repair")}
    </Button>
  );

  return (
    <PageLayout
      crumbs={
        <SiteCrumbs siteId={siteId} trail={[{ label: t("pageHeaders.blockHealth.title") }]} />
      }
      icon={<FirstAidKit size={24} />}
      title={t("pageHeaders.blockHealth.title")}
      description={t("pageHeaders.blockHealth.description")}
      actions={repairButton}
    >
      <ErrorBanner
        error={list.error ?? repair.error}
        onRetry={() => list.refetch()}
        retrying={list.isRefetching}
      />
      <ViewOnlyBanner reason={gate.reason} />
      {last?.unconfirmed && (
        <Banner
          variant="secondary"
          icon={<Info weight="fill" />}
          title={t("blockHealth.unconfirmed.title")}
          description={t("blockHealth.unconfirmed.description")}
        />
      )}
      <ListToolbar
        search={paging.search}
        onSearch={paging.setSearch}
        placeholder={t("blockHealth.search")}
        controlsLabel={t("blockHealth.version.label")}
        facets={[
          {
            label: t("blockHealth.version.label"),
            value: version,
            onValueChange: (v) => setVersion(v as Version),
            items: {
              draft: t("blockHealth.version.draft"),
              published: t("blockHealth.version.published"),
            },
          },
        ]}
        refresh={{
          onRefresh: () => void list.refetch(),
          loading: list.isRefetching && !list.isFetchingNextPage,
          label: t("blockHealth.refresh"),
        }}
      />
      {list.isSuccess && paging.total === 0 ? (
        <Empty
          icon={<FirstAidKit size={48} className="text-kumo-inactive" />}
          title={paging.search ? t("blockHealth.emptyFiltered") : t("blockHealth.empty")}
          description={t("blockHealth.emptyDescription")}
        />
      ) : (
        <LayerCard className="overflow-x-auto p-0">
          <Table>
            <BrokenBlocksHeader />
            <BrokenBlocksBody siteId={siteId} rows={paging.pageItems} loading={list.isPending} />
          </Table>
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
      {last && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Text variant="secondary" size="sm">
            {t("blockHealth.checked", { scanned, nodes: last.nodes })}
          </Text>
          {list.hasNextPage ? (
            <Button
              variant="secondary"
              onClick={() => void list.fetchNextPage()}
              loading={list.isFetchingNextPage}
            >
              {t("blockHealth.loadMore")}
            </Button>
          ) : (
            <Text variant="secondary" size="sm">
              {t("blockHealth.allChecked")}
            </Text>
          )}
        </div>
      )}
    </PageLayout>
  );
}
