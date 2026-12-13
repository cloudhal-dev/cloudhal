import {
  Banner,
  Button,
  Empty,
  LayerCard,
  LinkButton,
  ListToolbar,
  PageLayout,
  Table,
  Text,
} from "@cloudhal/ui";
import {
  ClockCounterClockwise,
  Funnel,
  Info,
  Key,
  UserFocus,
  UsersThree,
} from "@phosphor-icons/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ActivityDetailDialog } from "../components/ActivityDetailDialog.tsx";
import { ActivityHeader, ActivityRow, activityColumns } from "../components/ActivityRow.tsx";
import { useToolLabel } from "../components/Audit.tsx";
import { SiteCrumbs } from "../components/Crumbs.tsx";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { TableSkeleton } from "../components/TableSkeleton.tsx";
import { useCan, useMemberRoles } from "../components/useMe.ts";
import { useT } from "../i18n/index.tsx";
import {
  type ActivityFilter,
  AUDIT_CHANNELS,
  type ChannelFilter,
  type DecisionFilter,
  filterActivity,
  isFiltered,
  type KindFilter,
  NO_FILTER,
} from "../lib/activity.ts";
import { type AuditRow, api, isNotEnabled } from "../lib/api.ts";

const PAGE_SIZE = 50;

/** Whose trail: one site's, or the deployment's own events (members, invites; `audit:read`). */
export type ActivitySource = { kind: "site"; siteId: string } | { kind: "deployment" };

/**
 * Infinite, newest-first audit trail (cursor = `nextBefore`). A `channel` other than `all` is asked
 * of the server (RFC-0061 §4), so its pages hold only that channel's rows, however far back.
 */
export function useActivity(
  source: ActivitySource | string,
  pageSize = PAGE_SIZE,
  channel: ChannelFilter = "all",
) {
  const s: ActivitySource = typeof source === "string" ? { kind: "site", siteId: source } : source;
  const only = channel === "all" ? undefined : channel;
  return useInfiniteQuery({
    queryKey: ["activity", s.kind === "site" ? s.siteId : "deployment", pageSize, channel],
    queryFn: ({ pageParam }) =>
      s.kind === "site"
        ? api.activity.list(s.siteId, { limit: pageSize, before: pageParam, channel: only })
        : api.activity.deployment({ limit: pageSize, before: pageParam, channel: only }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    retry: (count, error) => !isNotEnabled(error) && count < 1,
  });
}

/** Site › Activity: every tool call and policy decision (DESIGN.md §2h). */
export function ActivityPage() {
  const t = useT();
  const { siteId } = useParams({ from: "/sites/$siteId" });
  // The list below shares this query (same key); a 404 means the server keeps no audit trail.
  const notEnabled = isNotEnabled(useActivity(siteId).error);
  // Without `audit:read` the server lists only the person's own rows and their agents' (RFC-0005).
  const seesAll = useCan("activity.all");
  return (
    <PageLayout
      crumbs={<SiteCrumbs siteId={siteId} trail={[{ label: t("pageHeaders.activity.title") }]} />}
      icon={<ClockCounterClockwise size={24} />}
      title={t("pageHeaders.activity.title")}
      description={t("pageHeaders.activity.description")}
    >
      {notEnabled ? (
        <Banner
          variant="secondary"
          icon={<Info weight="fill" />}
          title={t("activity.notEnabledTitle")}
          description={t("activity.notEnabledDescription")}
        />
      ) : (
        <>
          {!seesAll && (
            <Banner
              variant="secondary"
              icon={<UserFocus weight="fill" />}
              title={t("activity.ownOnlyTitle")}
              description={t("activity.ownOnly")}
            />
          )}
          <ActivityList source={{ kind: "site", siteId }} />
        </>
      )}
    </PageLayout>
  );
}

/** Toolbar, table and paging of the audit trail (the server keeps one). */
export function ActivityList({ source }: { source: ActivitySource }) {
  const t = useT();
  const label = useToolLabel();
  const [filter, setFilter] = useState<ActivityFilter>(NO_FILTER);
  const activity = useActivity(source, PAGE_SIZE, filter.channel);
  const roles = useMemberRoles();
  const siteId = source.kind === "site" ? source.siteId : undefined;
  const [selected, setSelected] = useState<AuditRow | undefined>();
  const loaded = useMemo(() => activity.data?.pages.flatMap((p) => p.items) ?? [], [activity.data]);
  const rows = useMemo(() => filterActivity(loaded, filter, label), [loaded, filter, label]);
  const filtered = isFiltered(filter);
  // An empty channel page is "no matches", not an empty trail.
  const nothingYet = activity.isSuccess && loaded.length === 0 && filter.channel === "all";

  return (
    <>
      <ErrorBanner
        error={activity.error}
        onRetry={() => activity.refetch()}
        retrying={activity.isRefetching}
      />
      {/* One row, one control height (Kumo default): search left; clear, filters and refresh right. */}
      <ListToolbar
        search={filter.search}
        onSearch={(search) => setFilter((f) => ({ ...f, search }))}
        placeholder={t("activity.search")}
        filters={
          filtered && (
            <Button variant="ghost" onClick={() => setFilter(NO_FILTER)}>
              {t("activity.clearFilters")}
            </Button>
          )
        }
        controlsLabel={t("activity.filters.label")}
        facets={[
          {
            label: t("activity.filters.kind"),
            value: filter.kind,
            onValueChange: (v) => setFilter((f) => ({ ...f, kind: v as KindFilter })),
            items: {
              all: t("activity.filters.allKinds"),
              agent: t("activity.kinds.agent"),
              human: t("activity.kinds.human"),
              system: t("activity.kinds.system"),
            },
          },
          {
            label: t("activity.filters.decision"),
            value: filter.decision,
            onValueChange: (v) => setFilter((f) => ({ ...f, decision: v as DecisionFilter })),
            items: {
              all: t("activity.filters.allDecisions"),
              allow: t("activity.decisions.allow"),
              "approval-required": t("activity.decisions.approval-required"),
              deny: t("activity.decisions.deny"),
            },
          },
          {
            label: t("activity.filters.channel"),
            value: filter.channel,
            onValueChange: (v) => setFilter((f) => ({ ...f, channel: v as ChannelFilter })),
            items: {
              all: t("activity.filters.allChannels"),
              ...Object.fromEntries(
                AUDIT_CHANNELS.map((c) => [c, t(`activity.channels.${c}`)] as const),
              ),
            },
          },
        ]}
        refresh={{
          label: t("activity.refresh"),
          loading: activity.isRefetching && !activity.isFetchingNextPage,
          onRefresh: () => void activity.refetch(),
        }}
      />
      {/* Kumo Empty is framed itself: it takes the table's place, never inside the LayerCard. */}
      {nothingYet && source.kind === "deployment" ? (
        <Empty
          icon={<UsersThree size={48} className="text-kumo-inactive" />}
          title={t("members.activity.empty")}
          description={t("members.activity.emptyDescription")}
        />
      ) : nothingYet ? (
        <Empty
          icon={<ClockCounterClockwise size={48} className="text-kumo-inactive" />}
          title={t("activity.empty")}
          description={t("activity.emptyDescription")}
          commandLine="cloudhal mcp"
          contents={
            <LinkButton href="/agents" variant="secondary" icon={Key}>
              {t("commands.createAgentKey")}
            </LinkButton>
          }
        />
      ) : activity.isSuccess && rows.length === 0 ? (
        // Filtered to nothing: in the table's place, without a header to scroll past.
        <Empty
          icon={<Funnel size={48} className="text-kumo-inactive" />}
          title={t("activity.noMatches")}
          description={t("activity.noMatchesDescription")}
          contents={
            <Button variant="secondary" onClick={() => setFilter(NO_FILTER)}>
              {t("activity.clearFilters")}
            </Button>
          }
        />
      ) : (
        <LayerCard className="overflow-x-auto p-0">
          <Table>
            <ActivityHeader siteId={siteId} />
            {activity.isPending ? (
              <TableSkeleton columns={activityColumns(siteId)} rows={6} />
            ) : (
              <Table.Body>
                {rows.map((r) => (
                  <ActivityRow
                    key={r.id}
                    row={r}
                    siteId={siteId}
                    staffRole={roles.get(r.actor.id)}
                    onSelect={setSelected}
                  />
                ))}
              </Table.Body>
            )}
          </Table>
        </LayerCard>
      )}
      {!nothingYet && activity.isSuccess && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Text variant="secondary" size="sm">
            {t("activity.showing", { shown: rows.length, loaded: loaded.length })}
          </Text>
          {activity.hasNextPage ? (
            <Button
              variant="secondary"
              onClick={() => activity.fetchNextPage()}
              loading={activity.isFetchingNextPage}
            >
              {t("activity.loadMore")}
            </Button>
          ) : (
            <Text variant="secondary" size="sm">
              {t("activity.allLoaded")}
            </Text>
          )}
        </div>
      )}
      <ActivityDetailDialog
        siteId={siteId}
        row={selected}
        onOpenChange={(o) => !o && setSelected(undefined)}
      />
    </>
  );
}
