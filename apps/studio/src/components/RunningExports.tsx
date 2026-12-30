/**
 * Site settings › Copy in progress (RFC-0064 §5): the copies the Owner approved for `cloudhal pull`
 * that have not ended, each with **Stop**, which ends its token at once. The section is there only
 * while one runs, and only for the Owner; nobody else can approve or stop one.
 */
import { Button, InsetPanel, Text } from "@cloudhal/ui";
import { Stop } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatDate, useI18n, useT } from "../i18n/index.tsx";
import type { RunningExport } from "../lib/api/export-grants.ts";
import { api } from "../lib/api.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useMe } from "./useMe.ts";

/** The section's id in the settings table of contents. */
export const RUNNING_EXPORTS_SECTION = "copy";

const exportsKey = (siteId: string) => ["export-grants", siteId] as const;

/** While one runs the list is asked again: the command ends its copy without Studio. */
const REFRESH_MS = 10_000;

/** Whether the server takes approvals, asked once. */
export function useExportGrants(enabled: boolean) {
  return useQuery({
    queryKey: ["export-grants-available"],
    queryFn: api.exportGrants.available,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** The Owner's running copies; empty for anyone else and where the server takes none. */
export function useRunningExports(siteId: string): RunningExport[] {
  const owner = useMe().data?.role === "owner";
  const available = useExportGrants(owner);
  const query = useQuery({
    queryKey: exportsKey(siteId),
    queryFn: () => api.exportGrants.running(siteId),
    enabled: available.data === true,
    retry: false,
    refetchInterval: ({ state }) => (state.data?.length ? REFRESH_MS : false),
  });
  return owner ? (query.data ?? []) : [];
}

export function RunningExportsSection({ siteId }: { siteId: string }) {
  const t = useT("exportApproval");
  const { locale } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const running = useRunningExports(siteId);
  const [stopping, setStopping] = useState<string>();
  const stop = useMutation({
    mutationFn: (id: string) => api.exportGrants.stop(siteId, id),
    onSuccess: () => {
      setStopping(undefined);
      toast.success(t("exportApproval.running.stopped"));
    },
    // Also after a refusal: the copy may have ended by itself.
    onSettled: () => qc.invalidateQueries({ queryKey: exportsKey(siteId) }),
  });
  const time = (iso: string) => formatDate(locale, iso, { timeStyle: "short" });
  if (running.length === 0) return null;
  return (
    <SettingsSection
      id={RUNNING_EXPORTS_SECTION}
      title={t("exportApproval.running.title")}
      description={t("exportApproval.running.description")}
    >
      {running.map((copy) => (
        <InsetPanel key={copy.id} layout="row">
          <div className="grid gap-1.5">
            <Text bold>
              {copy.started
                ? t("exportApproval.running.reading")
                : t("exportApproval.running.waiting")}
            </Text>
            <Text variant="secondary" size="sm">
              {t("exportApproval.running.times", {
                start: time(copy.createdAt),
                end: time(copy.expiresAt),
              })}
            </Text>
          </div>
          <Button
            variant="secondary-destructive"
            icon={<Stop />}
            onClick={() => {
              stop.reset();
              setStopping(copy.id);
            }}
          >
            {t("exportApproval.running.stop")}
          </Button>
        </InsetPanel>
      ))}
      <ConfirmDialog
        open={stopping !== undefined}
        onOpenChange={(open) => !open && setStopping(undefined)}
        title={t("exportApproval.running.confirm.title")}
        description={t("exportApproval.running.confirm.description")}
        confirmLabel={t("exportApproval.running.stop")}
        busy={stop.isPending}
        error={stop.error}
        onConfirm={() => stopping && stop.mutate(stopping)}
      />
    </SettingsSection>
  );
}
