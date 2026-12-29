/** The changes of one kind in the Compare dialog (DESIGN.md §2i): each node, its author, its revision. */
import { Badge, InlineCopyText, LayerCard, Link, Table, Text } from "@cloudhal/ui";
import { Minus, Plus, Star } from "@phosphor-icons/react";
import { useT } from "../i18n/index.tsx";
import type { AssignmentDelta, SnapshotDiff } from "../lib/api.ts";
import type { DiffRow } from "../lib/diff.ts";
import type { MenuDiffSummary } from "../lib/menus.ts";
import { ActorCell } from "./Audit.tsx";
import { SnapshotNodeChanges } from "./BodyChanges.tsx";
import type { TaxonomyData } from "./Taxonomy.tsx";

/** What a node is called now, where it is edited, and its path. */
export type NodeName = { title?: string; href?: string; detail?: string };

/**
 * How an article's terms moved between the two snapshots (RFC-0002 §6.4): "+ Tag AI",
 * "− Tag LLMs", "Primary category → News", as quiet badges under the article's row.
 */
function AssignmentDeltas({ deltas, data }: { deltas: AssignmentDelta[]; data: TaxonomyData }) {
  const t = useT("menus");
  const name = (id: string | null) => {
    if (!id) return t("diff.assignments.none");
    const term = data.byId.get(id)?.term;
    return term ? data.name(term) : id;
  };
  const taxLabel = (key: string) => {
    const tax = data.taxonomies.data?.find((x) => x.key === key);
    return (tax ? data.label(tax, "singular") : key).toLocaleLowerCase();
  };
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1" data-testid="assignment-deltas">
      {deltas.flatMap((d) => [
        ...d.added.map((id) => (
          <Badge key={`+${d.taxonomy}${id}`} variant="outline" icon={<Plus />}>
            {t("diff.assignments.added", { taxonomy: taxLabel(d.taxonomy), name: name(id) })}
          </Badge>
        )),
        ...d.removed.map((id) => (
          <Badge key={`-${d.taxonomy}${id}`} variant="outline" icon={<Minus />}>
            {t("diff.assignments.removed", { taxonomy: taxLabel(d.taxonomy), name: name(id) })}
          </Badge>
        )),
        ...(d.primary
          ? [
              <Badge key={`*${d.taxonomy}`} variant="outline" icon={<Star />}>
                {t("diff.assignments.primary", {
                  taxonomy: taxLabel(d.taxonomy),
                  name: name(d.primary.to),
                })}
              </Badge>,
            ]
          : []),
      ])}
    </span>
  );
}

/** A menu's delta under its row (RFC-0003 §6.3 counts): "+2 −1 ↕1 ~1" and "3 → 4 items". */
function MenuDeltaBadges({ summary }: { summary: MenuDiffSummary }) {
  const t = useT("menus");
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1" data-testid="menu-delta-summary">
      <Badge variant="outline">
        {t("menus.diff.summary", {
          added: summary.added,
          removed: summary.removed,
          moved: summary.moved,
          changed: summary.changed,
        })}
      </Badge>
      <Badge variant="outline">
        {t("menus.diff.items", { before: summary.before, after: summary.after })}
      </Badge>
    </span>
  );
}

/**
 * Who made the change (RFC-0059 A3): the last author between the two snapshots, how many others
 * there were, and in plain words when nobody was recorded. Never who took the snapshot.
 */
function ChangeAuthor({ row }: { row: DiffRow }) {
  const t = useT("history");
  if (row.author === undefined) return null;
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
      data-testid="change-author"
    >
      <Text variant="secondary" size="sm" as="span">
        {!row.author
          ? t("history.diff.notRecorded")
          : row.change === "removed"
            ? t("history.diff.removedBy")
            : t("history.diff.changedBy")}
      </Text>
      {row.author && <ActorCell actor={row.author} />}
      {row.others !== undefined && (
        <Text variant="secondary" size="sm" as="span">
          {t("history.diff.others", { count: row.others })}
        </Text>
      )}
    </div>
  );
}

export function SnapshotDiffTable({
  siteId,
  rows,
  name,
  data,
  taxonomy,
  from,
  to,
}: {
  siteId: string;
  rows: readonly DiffRow[];
  name: (row: DiffRow) => NodeName;
  data: SnapshotDiff;
  taxonomy: TaxonomyData;
  /** The two snapshots compared. */
  from: string;
  to: string;
}) {
  const t = useT("menus");
  const menuOf = (id: string) => data.menus?.find((m) => m.menuId === id);
  const deltasOf = (id: string) => (data.assignments ?? []).filter((d) => d.entryId === id);
  return (
    <LayerCard className="overflow-x-auto p-0">
      <Table layout="fixed">
        <colgroup>
          <col />
          <col className="w-32" />
        </colgroup>
        <Table.Header variant="compact">
          <Table.Row>
            <Table.Head>{t("diff.columns.item")}</Table.Head>
            <Table.Head>{t("diff.columns.revision")}</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.map((row) => {
            const n = name(row);
            return (
              <Table.Row key={row.id} data-node-id={row.id}>
                <Table.Cell>
                  <div className="grid min-w-0 gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      {/* It wraps, in its own direction: a Link is a box, which `truncate` cuts anywhere (#962). */}
                      <span dir="auto" className="min-w-0 wrap-anywhere">
                        {n.title ? (
                          n.href ? (
                            <Link href={n.href} variant="plain">
                              <Text bold as="span">
                                {n.title}
                              </Text>
                            </Link>
                          ) : (
                            <Text bold as="span">
                              {n.title}
                            </Text>
                          )
                        ) : (
                          <Text variant="secondary" as="span">
                            {t("diff.gone")}
                          </Text>
                        )}
                      </span>
                      <span className="shrink-0">
                        <Badge variant="outline">{t(`diff.kinds.${row.kind}`)}</Badge>
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      {n.detail && (
                        <Text variant="mono-secondary" as="span" truncate>
                          {n.detail}
                        </Text>
                      )}
                      <InlineCopyText>{row.id}</InlineCopyText>
                    </div>
                    <ChangeAuthor row={row} />
                    {row.kind === "menu" && menuOf(row.id) && (
                      <MenuDeltaBadges summary={menuOf(row.id) as MenuDiffSummary} />
                    )}
                    {row.kind === "contentEntry" && deltasOf(row.id).length > 0 && (
                      <AssignmentDeltas deltas={deltasOf(row.id)} data={taxonomy} />
                    )}
                    {row.change === "changed" &&
                      (row.kind === "contentEntry" || row.kind === "page") && (
                        <SnapshotNodeChanges
                          siteId={siteId}
                          nodeId={row.id}
                          fromSnapshot={from}
                          toSnapshot={to}
                        />
                      )}
                  </div>
                </Table.Cell>
                <Table.Cell className="align-top">
                  <Text variant="mono-secondary" as="span">
                    {row.from !== undefined && row.to !== undefined
                      ? t("diff.revs", { from: row.from, to: row.to })
                      : t("diff.rev", { rev: row.to ?? row.from ?? 0 })}
                  </Text>
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>
    </LayerCard>
  );
}
