import type { Snapshot } from "@cloudhal/core-contracts";
import { entryPath } from "@cloudhal/core-ts/permalinks";
import {
  Badge,
  InsetPanel,
  LayerDialog,
  SectionEmpty,
  SkeletonLine,
  Tabs,
  Text,
} from "@cloudhal/ui";
import { Equals, GitDiff, MinusCircle, PencilSimple, PlusCircle } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useI18n, useT } from "../i18n/index.tsx";
import { api, type SnapshotDiff } from "../lib/api.ts";
import { CHANGES, type Change, type DiffBase, type DiffRow, diffRows } from "../lib/diff.ts";
import { entryHref } from "../lib/entry-href.ts";
import { assetTitle, formatSize, typeLabel } from "../lib/media.ts";
import { foldTarget } from "../lib/snapshots.ts";
import { archivePath } from "../lib/taxonomy.ts";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { FoldedDiff, JumpedNote } from "./FoldedSnapshots.tsx";
import { useMenuTitle } from "./Menus.tsx";
import { type NodeName, SnapshotDiffTable } from "./SnapshotDiffTable.tsx";
import { taxonomyKeys, useTaxonomyData } from "./Taxonomy.tsx";
import { useDiffBases, useReloadFolded } from "./useSnapshots.ts";

const CHANGE_STYLE: Record<
  Change,
  { variant: "success" | "warning" | "error"; icon: typeof PlusCircle }
> = {
  added: { variant: "success", icon: PlusCircle },
  changed: { variant: "warning", icon: PencilSimple },
  removed: { variant: "error", icon: MinusCircle },
};

/** Resolves node ids to titles and editor links using the site's current pages and articles. */
function useNodeNames(siteId: string, enabled: boolean) {
  const { locale } = useI18n();
  const site = useQuery({
    queryKey: ["site", siteId],
    queryFn: () => api.sites.get(siteId),
    enabled,
  });
  const pages = useQuery({
    queryKey: ["pages", siteId],
    queryFn: () => api.pages.list(siteId),
    enabled,
  });
  const entries = useQuery({
    queryKey: ["entries", siteId, "all"],
    queryFn: () => api.entries.list(siteId),
    enabled,
  });
  const taxonomy = useTaxonomyData(siteId, enabled);
  const redirects = useQuery({
    queryKey: taxonomyKeys.redirects(siteId),
    queryFn: () => api.redirects.list(siteId),
    enabled,
  });
  // Media (RFC-0004): the library names a file — retired ones too; deleted ones are gone.
  const assets = useQuery({
    queryKey: ["assets", siteId, "diff"],
    queryFn: () => api.assets.list(siteId, { limit: 200 }),
    enabled,
  });
  return (row: DiffRow): NodeName => {
    if (row.kind === "site") {
      return site.data?.id === row.id
        ? { title: site.data.name, detail: `/${site.data.slug}` }
        : {};
    }
    if (row.kind === "page") {
      const page = pages.data?.find((p) => p.id === row.id);
      return page
        ? { title: page.title, detail: page.path, href: `/sites/${siteId}/pages/${page.id}` }
        : {};
    }
    if (row.kind === "taxonomy") {
      const tax = taxonomy.taxonomies.data?.find((x) => x.id === row.id);
      return tax
        ? {
            title: taxonomy.label(tax),
            detail: tax.archive.basePath,
            href: `/sites/${siteId}/taxonomy?taxonomy=${tax.key}`,
          }
        : {};
    }
    if (row.kind === "term") {
      const term = taxonomy.byId.get(row.id)?.term;
      const tax = term && taxonomy.taxonomies.data?.find((x) => x.id === term.taxonomyId);
      return term
        ? {
            title: taxonomy.name(term),
            ...(tax ? { detail: archivePath(tax, term.slug) } : {}),
            href: `/sites/${siteId}/taxonomy/${term.id}`,
          }
        : {};
    }
    if (row.kind === "redirect") {
      const r = redirects.data?.find((x) => x.id === row.id);
      return r ? { title: `${r.from} → ${r.to}`, href: `/sites/${siteId}/redirects` } : {};
    }
    if (row.kind === "asset") {
      const item = assets.data?.assets.find((a) => a.asset.id === row.id);
      return item
        ? {
            title: assetTitle(item.asset, locale, site.data?.defaultLocale),
            detail: `${typeLabel(item.asset.mediaType)} · ${formatSize(item.asset.bytes, locale)}`,
            href: `/sites/${siteId}/media/${item.asset.id}`,
          }
        : {};
    }
    const entry = entries.data?.find((e) => e.id === row.id);
    return entry
      ? {
          title: entry.title,
          detail: entryPath(site.data, entry),
          href: entryHref(siteId, entry.id, entry.collection),
        }
      : {};
  };
}

/** The base (previous or live, when both exist) and how much changed. */
function DiffToolbar({
  available,
  effective,
  onBase,
  groups,
}: {
  available: readonly DiffBase[];
  effective: DiffBase;
  onBase: (base: DiffBase) => void;
  groups: Record<Change, DiffRow[]> | undefined;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {available.length > 1 ? (
        <Tabs
          variant="segmented"
          size="sm"
          value={effective}
          onValueChange={(v) => onBase(v as DiffBase)}
          tabs={available.map((b) => ({
            value: b,
            label: b === "live" ? t("diff.live") : t("diff.previous"),
          }))}
        />
      ) : (
        <Text variant="secondary" size="sm" as="span">
          {t("diff.against")}: {effective === "live" ? t("diff.live") : t("diff.previous")}
        </Text>
      )}
      {groups && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="diff-counts">
          {CHANGES.map((c) => {
            const Icon = CHANGE_STYLE[c].icon;
            const count = groups[c].length;
            // Zero counts stay readable but quiet, so the colour points at what changed.
            return (
              <span key={c} data-change-count={c} className="inline-flex">
                <Badge variant={count > 0 ? CHANGE_STYLE[c].variant : "secondary"} icon={<Icon />}>
                  {t(`diff.counts.${c}`, { count })}
                </Badge>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function DiffSkeleton() {
  return (
    <InsetPanel className="gap-3">
      <SkeletonLine />
      <SkeletonLine />
      <SkeletonLine />
    </InsetPanel>
  );
}

/**
 * What a snapshot changed, against its predecessor or the live version (DESIGN.md §2i): counts as
 * badges, then one table per change type. Nodes are named from the site's current content; ones
 * that have since been deleted say so. A folded snapshot (RFC-0059 §4.4) has nothing to compare: it
 * leads to the one it went into, and folded ancestors are passed over for the nearest whole one.
 */
export function SnapshotDiffDialog({
  siteId,
  snapshot: current,
  publishedSnapshotId,
  onOpenChange,
}: {
  siteId: string;
  snapshot: Snapshot | undefined;
  publishedSnapshotId: string | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT("menus", "history");
  const open = current !== undefined;
  // Keep the last snapshot on screen while the dialog animates closed.
  const last = useRef(current);
  if (current) last.current = current;
  const snapshot = current ?? last.current;
  const { bases, jumped, kept, pending } = useDiffBases(
    siteId,
    snapshot,
    publishedSnapshotId,
    open,
  );
  const folded = snapshot && foldTarget(snapshot);
  const available = (["previous", "live"] as const).filter((b) => bases[b]);
  const [against, setAgainst] = useState<DiffBase>("previous");
  useEffect(() => {
    if (snapshot) setAgainst("previous");
  }, [snapshot?.id]);
  const effective: DiffBase = bases[against] ? against : (available[0] ?? "previous");
  const baseId = bases[effective];
  const diff = useQuery({
    queryKey: ["snapshot-diff", siteId, baseId, snapshot?.id],
    queryFn: () =>
      api.snapshots.diff(siteId, baseId as string, (snapshot as Snapshot).id, {
        assignments: true,
        menus: true,
      }),
    enabled: open && !pending && !!baseId && !!snapshot,
    staleTime: Number.POSITIVE_INFINITY, // snapshots are immutable
  });
  useReloadFolded(siteId, diff.error);
  const nodeName = useNodeNames(siteId, open);
  const menuTitle = useMenuTitle();
  const menuOf = (id: string) => diff.data?.menus?.find((m) => m.menuId === id);
  // Menus are named from the diff itself (key and delta), so a deleted menu keeps its name.
  const name = (row: DiffRow): NodeName => {
    if (row.kind !== "menu") return nodeName(row);
    const m = menuOf(row.id);
    if (!m) return {};
    return {
      title: menuTitle(m.key),
      ...(m.change !== "removed"
        ? { href: `/sites/${siteId}/navigation?menu=${encodeURIComponent(m.key)}` }
        : {}),
    };
  };
  const taxonomy = useTaxonomyData(siteId, open);
  const groups = diff.data ? diffRows(diff.data) : undefined;
  const total = groups ? CHANGES.reduce((n, c) => n + groups[c].length, 0) : 0;
  const title = snapshot?.label ?? snapshot?.id ?? "";

  return (
    <LayerDialog.Root open={open} onOpenChange={onOpenChange}>
      <LayerDialog.Content size="xl" closeLabel={t("common.close")}>
        <LayerDialog.Title>{t("diff.title", { name: title })}</LayerDialog.Title>
        <LayerDialog.Description>
          {folded
            ? t("history.mark.reason")
            : pending
              ? t("common.loading")
              : baseId
                ? t(`diff.descriptions.${effective}`)
                : t("diff.nothingToCompare")}
        </LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-5" data-testid="snapshot-diff">
            {available.length > 0 && (
              <DiffToolbar
                available={available}
                effective={effective}
                onBase={setAgainst}
                groups={groups}
              />
            )}
            {effective === "previous" && kept && <JumpedNote kept={kept} />}
            {jumped && !bases.previous && bases.live && (
              <Text variant="secondary" size="sm">
                {t("history.diff.noneLeft")}
              </Text>
            )}
            {total > 0 && !diff.data?.authors && (
              <Text variant="secondary" size="sm">
                {t("history.diff.noAuthors")}
              </Text>
            )}
            {folded ? (
              <FoldedDiff siteId={siteId} into={folded} />
            ) : pending ? (
              <DiffSkeleton />
            ) : available.length === 0 ? (
              <SectionEmpty
                icon={<GitDiff size={32} className="text-kumo-inactive" />}
                title={t("diff.nothingToCompare")}
                description={
                  jumped ? t("history.diff.noneLeft") : t("diff.nothingToCompareDescription")
                }
              />
            ) : diff.error ? (
              <ErrorBanner error={diff.error} onRetry={() => diff.refetch()} />
            ) : !groups ? (
              <DiffSkeleton />
            ) : total === 0 ? (
              <SectionEmpty
                icon={<Equals size={32} className="text-kumo-inactive" />}
                title={t("diff.none")}
                description={t("diff.noneDescription")}
              />
            ) : (
              CHANGES.filter((c) => groups[c].length > 0).map((c) => (
                <section key={c} className="grid gap-2" data-change={c}>
                  <div className="flex items-center gap-2">
                    <Text bold as="h3">
                      {t(`diff.${c}`)}
                    </Text>
                    <Badge variant="secondary">{groups[c].length}</Badge>
                  </div>
                  <SnapshotDiffTable
                    siteId={siteId}
                    rows={groups[c]}
                    name={name}
                    data={diff.data as SnapshotDiff}
                    taxonomy={taxonomy}
                    from={baseId as string}
                    to={(snapshot as Snapshot).id}
                  />
                </section>
              ))
            )}
          </div>
        </LayerDialog.Body>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}
