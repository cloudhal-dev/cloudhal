import { InlineCopyText, Text } from "@cloudhal/ui";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/index.tsx";
import { absoluteTime, requestedByAgent } from "../lib/activity.ts";
import type { AuditRow } from "../lib/api.ts";
import { ModeBadge } from "./AgentModes.tsx";
import { ElevationGrant } from "./Audit.tsx";

/** One label/value pair of the activity detail dialog's `<dl>`. */
export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4">
      <dt>
        <Text variant="secondary" size="sm" as="span">
          {label}
        </Text>
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/**
 * The rows only agents' events have: the mode the call ran under (ADR-0015), a time-boxed
 * elevation it ran in (ADR-0016), and for an `agent-key.elevate` event the mode it granted.
 */
export function AgentRows({ row }: { row: AuditRow }) {
  const { t, locale } = useI18n();
  const requestId = requestedByAgent(row);
  return (
    <>
      {row.mode && row.actor.kind === "agent" && (
        <DetailRow label={t("activity.detail.mode")}>
          <div className="grid gap-1">
            <ModeBadge mode={row.mode} elevation={row.elevation} />
            <Text variant="secondary" size="sm">
              {t("activity.detail.modeHint")}
            </Text>
          </div>
        </DetailRow>
      )}
      {row.elevation && row.actor.kind === "agent" && (
        <DetailRow label={t("activity.detail.elevation")}>
          <div className="grid gap-1" data-testid="activity-elevation">
            <Text as="span">
              {t("agents.elevation.marker", {
                from: t(`agents.modes.names.${row.elevation.from}`),
                time: absoluteTime(row.elevation.until, locale),
              })}
            </Text>
            <Text variant="secondary" size="sm">
              {t("activity.detail.elevationHint", {
                from: t(`agents.modes.names.${row.elevation.from}`),
              })}
            </Text>
          </div>
        </DetailRow>
      )}
      {row.tool === "agent-key.elevate" && row.elevation && row.mode && (
        <DetailRow label={t("activity.detail.elevationGranted")}>
          <div className="grid gap-1.5" data-testid="activity-elevation-grant">
            <ElevationGrant row={row} />
            <Text as="span">
              {t("activity.detail.elevationGrantedUntil", {
                mode: t(`agents.modes.names.${row.mode}`),
                time: absoluteTime(row.elevation.until, locale),
                from: t(`agents.modes.names.${row.elevation.from}`),
              })}
            </Text>
            {requestId && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Text variant="secondary" size="sm" as="span">
                  {t("activity.detail.requestedByAgent")}
                </Text>
                <InlineCopyText>{requestId}</InlineCopyText>
              </div>
            )}
          </div>
        </DetailRow>
      )}
    </>
  );
}
