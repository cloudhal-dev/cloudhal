import { Button, DirectionalIcon, Link, Table, Text } from "@cloudhal/ui";
import { CaretRight } from "@phosphor-icons/react";
import { useT } from "../i18n/index.tsx";
import type { AuditRow, Role } from "../lib/api.ts";
import { ActorCell, ChannelCell, DecisionCell, Outcome, ToolCell, useToolLabel } from "./Audit.tsx";
import { RelativeTime } from "./RelativeTime.tsx";

/** The audit table's columns; deployment events (members, invites) leave out skill and snapshot. */
export function ActivityHeader({ siteId }: { siteId: string | undefined }) {
  const t = useT();
  return (
    <Table.Header>
      <Table.Row>
        <Table.Head>{t("activity.columns.tool")}</Table.Head>
        <Table.Head>{t("activity.columns.decision")}</Table.Head>
        <Table.Head>{t("activity.columns.actor")}</Table.Head>
        <Table.Head>{t("activity.columns.channel")}</Table.Head>
        <Table.Head>{t("activity.columns.when")}</Table.Head>
        <Table.Head>{t("activity.columns.outcome")}</Table.Head>
        {/* Deployment events (members, invites) run no skill and take no snapshot. */}
        {siteId && <Table.Head>{t("activity.columns.skill")}</Table.Head>}
        {siteId && <Table.Head>{t("activity.columns.snapshot")}</Table.Head>}
        <Table.Head sticky="right" />
      </Table.Row>
    </Table.Header>
  );
}

/** Columns of `ActivityHeader` with and without a site (for the loading skeleton). */
export const activityColumns = (siteId: string | undefined) => (siteId ? 9 : 7);

/** "—" for a column an event has no value in. */
function None() {
  return (
    <Text variant="secondary" as="span">
      —
    </Text>
  );
}

/**
 * One audit event. Mouse users can click anywhere on the row; the trailing button is the
 * keyboard/screen-reader path to the same dialog.
 */
export function ActivityRow({
  row: r,
  siteId,
  staffRole,
  onSelect,
}: {
  row: AuditRow;
  siteId: string | undefined;
  /** A person's staff role, shown next to their name. */
  staffRole: Role | undefined;
  onSelect: (row: AuditRow) => void;
}) {
  const t = useT();
  const label = useToolLabel();
  return (
    <Table.Row
      data-event-id={r.id}
      data-decision={r.decision}
      onClick={() => onSelect(r)}
      className="cursor-pointer hover:bg-kumo-tint"
    >
      <Table.Cell className="whitespace-nowrap">
        <ToolCell tool={r.tool} row={r} />
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        <DecisionCell row={r} />
      </Table.Cell>
      <Table.Cell className="min-w-56 max-w-80">
        <ActorCell actor={r.actor} mode={r.mode} elevation={r.elevation} role={staffRole} />
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap" data-channel={r.channel ?? "none"}>
        <ChannelCell channel={r.channel} />
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        <RelativeTime iso={r.at} />
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        <Outcome outcome={r.outcome} />
      </Table.Cell>
      {siteId && (
        <Table.Cell className="whitespace-nowrap">
          {r.skill ? (
            <Text variant="mono-secondary" as="span">
              {r.skill}
            </Text>
          ) : (
            <None />
          )}
        </Table.Cell>
      )}
      {siteId && (
        <Table.Cell className="whitespace-nowrap">
          {r.snapshotId ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: only stops the row click
            // biome-ignore lint/a11y/useKeyWithClickEvents: the link handles keys itself
            <span onClick={(e) => e.stopPropagation()}>
              <Link href={`/sites/${siteId}/snapshots?diff=${r.snapshotId}`} variant="inline">
                <span className="font-mono text-[0.9em]">{r.snapshotId}</span>
              </Link>
            </span>
          ) : (
            <None />
          )}
        </Table.Cell>
      )}
      <Table.Cell sticky="right" className="text-end">
        <Button
          variant="ghost"
          size="xs"
          shape="square"
          icon={<DirectionalIcon icon={CaretRight} />}
          aria-label={`${t("activity.viewEvent")}: ${label(r.tool)}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(r);
          }}
        />
      </Table.Cell>
    </Table.Row>
  );
}
