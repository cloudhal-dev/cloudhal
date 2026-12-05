/**
 * The block health table's head and body (RFC-0051 §4; the screen draws the `LayerCard` and
 * `Table`): one row per block the site does not draw, with where it is (linked to its editor),
 * the block, why, and whether Repair fixes it.
 */
import { Badge, Link, Table, Text } from "@cloudhal/ui";
import { useT } from "../i18n/index.tsx";
import type { BrokenBlock, BrokenBlockReason } from "../lib/api/block-health.ts";
import { entryHref } from "../lib/entry-href.ts";
import { TableSkeleton } from "./TableSkeleton.tsx";

export const BROKEN_BLOCK_COLUMNS = 4;

const REASON_VARIANT: Record<BrokenBlockReason, "warning" | "error" | "secondary"> = {
  props: "warning",
  unknown: "error",
  structure: "error",
  removed: "secondary",
};

/** The editor that holds the block: a page, an article, or the site's footer (settings). */
export function brokenBlockHref(siteId: string, b: BrokenBlock): string {
  if (b.nodeKind === "page") return `/sites/${siteId}/pages/${b.nodeId}`;
  if (b.nodeKind === "contentEntry") return entryHref(siteId, b.nodeId);
  return `/sites/${siteId}/settings`;
}

export function BrokenBlocksHeader() {
  const t = useT("blockHealth");
  return (
    <Table.Header>
      <Table.Row>
        <Table.Head>{t("blockHealth.columns.where")}</Table.Head>
        <Table.Head>{t("blockHealth.columns.block")}</Table.Head>
        <Table.Head>{t("blockHealth.columns.problem")}</Table.Head>
        <Table.Head>{t("blockHealth.columns.fix")}</Table.Head>
      </Table.Row>
    </Table.Header>
  );
}

export function BrokenBlocksBody({
  siteId,
  rows,
  loading,
}: {
  siteId: string;
  rows: readonly BrokenBlock[];
  loading: boolean;
}) {
  const t = useT("blockHealth");
  if (loading) return <TableSkeleton columns={BROKEN_BLOCK_COLUMNS} />;
  return (
    <Table.Body>
      {rows.map((b) => (
        <Table.Row
          key={`${b.nodeId}:${b.where}:${b.componentId}`}
          data-node-id={b.nodeId}
          data-reason={b.reason}
        >
          <Table.Cell>
            <span className="grid min-w-44 gap-1">
              <Link href={brokenBlockHref(siteId, b)} variant="plain">
                <Text as="span" truncate>
                  {b.title}
                </Text>
              </Link>
              <Text variant="secondary" size="sm" as="span">
                {t(`blockHealth.kinds.${b.nodeKind}`)}
              </Text>
            </span>
          </Table.Cell>
          <Table.Cell>
            <span className="grid min-w-40 gap-1">
              <Text variant="mono" as="span">
                {b.component ?? b.componentId}
              </Text>
              <Text variant="mono-secondary" as="span" truncate>
                {b.where}
              </Text>
            </span>
          </Table.Cell>
          <Table.Cell>
            <span className="grid min-w-48 gap-1">
              <span className="inline-flex">
                <Badge variant={REASON_VARIANT[b.reason]}>
                  {t(`blockHealth.reasons.${b.reason}`)}
                </Badge>
              </span>
              {b.issues[0] && (
                <Text variant="secondary" size="sm" as="span">
                  {b.issues[0]}
                </Text>
              )}
            </span>
          </Table.Cell>
          <Table.Cell className="whitespace-nowrap">
            <Badge variant={b.migratable ? "info" : "outline"}>
              {b.migratable ? t("blockHealth.fix.repair") : t("blockHealth.fix.manual")}
            </Badge>
          </Table.Cell>
        </Table.Row>
      ))}
    </Table.Body>
  );
}
