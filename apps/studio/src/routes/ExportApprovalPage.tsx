/**
 * `/pull/approve` (RFC-0064): where `cloudhal pull` sends the Owner's browser on a site whose
 * deployment token nobody holds. It names the site, what the copy holds and leaves out, and takes
 * the answer back to the command on this computer: a one-use code, or that it was cancelled
 * (`lib/export-approval.ts`). A sign-in older than 15 minutes is renewed by `StepUpHost`.
 */
import { Banner, Button, PageLayout, SectionCard, Text } from "@cloudhal/ui";
import { CheckCircle, DownloadSimple, Info, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useExportGrants } from "../components/RunningExports.tsx";
import { useMe } from "../components/useMe.ts";
import { useT } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import {
  type ExportAnswer,
  type ExportRequest,
  exportAnswerUrl,
  parseExportRequest,
} from "../lib/export-approval.ts";

const HOLDS = ["content", "history", "media", "takedowns"] as const;

export function ExportApprovalPage() {
  const t = useT("exportApproval");
  const [request] = useState(() => parseExportRequest(window.location.search));
  const me = useMe();
  const site = useQuery({
    queryKey: ["site", request?.siteId],
    queryFn: () => api.sites.get(request?.siteId as string),
    enabled: request !== undefined,
    retry: false,
  });
  const available = useExportGrants(request !== undefined);
  const loading = request !== undefined && (me.isPending || site.isPending || available.isPending);
  const error = me.error ?? site.error ?? available.error;
  const ready = !loading && request && site.data && me.data && available.data !== undefined;
  return (
    <PageLayout
      icon={<DownloadSimple size={24} />}
      title={loading || ready ? t("exportApproval.title") : t("exportApproval.invalid.title")}
      description={
        site.data ? t("exportApproval.description", { site: site.data.name }) : undefined
      }
      loading={loading}
      width="narrow"
    >
      {ready && available.data && <Approval request={request} owner={me.data?.role === "owner"} />}
      {ready && !available.data && (
        <Banner
          variant="alert"
          icon={<Info weight="fill" />}
          title={t("exportApproval.unavailable.title")}
          description={t("exportApproval.unavailable.description")}
        />
      )}
      {!ready && !loading && (
        <Banner
          variant="error"
          icon={<WarningCircle weight="fill" />}
          description={error ? apiErrorText(t, error) : t("exportApproval.invalid.description")}
        />
      )}
    </PageLayout>
  );
}

function Approval({ request, owner }: { request: ExportRequest; owner: boolean }) {
  const t = useT("exportApproval");
  const [answered, setAnswered] = useState<"sent" | "cancelled">();
  const answer = (value: ExportAnswer) => {
    setAnswered("code" in value ? "sent" : "cancelled");
    window.location.assign(exportAnswerUrl(request, value));
  };
  const approve = useMutation({
    mutationFn: () => api.exportGrants.approve(request.siteId, request.challenge),
    onSuccess: ({ code }) => answer({ code }),
  });
  if (answered)
    return (
      <div role="status">
        <Banner
          icon={answered === "sent" ? <CheckCircle weight="fill" /> : <Info weight="fill" />}
          title={t(`exportApproval.${answered}.title`)}
          description={t(`exportApproval.${answered}.description`)}
        />
      </div>
    );
  return (
    <div className="grid gap-6">
      {!owner && (
        <Banner
          variant="alert"
          icon={<Info weight="fill" />}
          title={t("exportApproval.notOwner.title")}
          description={t("exportApproval.notOwner.description")}
        />
      )}
      {approve.error && (
        <div role="alert">
          <Banner
            variant="error"
            icon={<WarningCircle weight="fill" />}
            title={t("exportApproval.failed")}
            description={apiErrorText(t, approve.error)}
          />
        </div>
      )}
      <SectionCard
        icon={<DownloadSimple size={16} />}
        title={t("exportApproval.holds.title")}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={approve.isPending}
              onClick={() => answer({ error: "access_denied" })}
            >
              {t("common.cancel")}
            </Button>
            {owner && (
              <Button
                variant="primary"
                loading={approve.isPending}
                onClick={() => approve.mutate()}
              >
                {t("exportApproval.approve")}
              </Button>
            )}
          </div>
        }
      >
        <div className="grid gap-4">
          {/* biome-ignore lint/a11y/useSemanticElements: raw lists are a design lint error (DESIGN.md §7) */}
          <div role="list" className="grid list-disc gap-1.5 ps-5">
            {HOLDS.map((part) => (
              <Text key={part} as="li">
                {t(`exportApproval.holds.${part}`)}
              </Text>
            ))}
          </div>
          <Text variant="secondary">{t("exportApproval.holds.leaves")}</Text>
          {owner && (
            <Banner
              variant="alert"
              size="sm"
              icon={<Info weight="fill" />}
              description={t("exportApproval.check")}
            />
          )}
        </div>
      </SectionCard>
    </div>
  );
}
