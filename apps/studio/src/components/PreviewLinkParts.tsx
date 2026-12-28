/** Site settings › Preview links: the snapshot choice and the minted link. */
import type { Site, Snapshot } from "@cloudhal/core-contracts";
import {
  Badge,
  Banner,
  ClipboardText,
  InsetPanel,
  LinkButton,
  Select,
  Text,
  Tooltip,
} from "@cloudhal/ui";
import { Warning } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { formatDate, useI18n } from "../i18n/index.tsx";
import { absoluteTime } from "../lib/activity.ts";
import { api, type PreviewLink } from "../lib/api.ts";
import { foldTarget } from "../lib/snapshots.ts";

function snapshotLabel(s: Snapshot, live: boolean, locale: string, liveLabel: string): string {
  const when = absoluteTime(s.createdAt, locale);
  const name = s.label ?? s.id;
  return `${name} · ${when}${live ? ` · ${liveLabel}` : ""}`;
}

/** The minted link in an `InsetPanel`: URL (or the bare token) to copy, target, expiry. */
export function PreviewResult({ link }: { link: PreviewLink }) {
  const { t, locale } = useI18n();
  const kind = link.target === "live" ? "live" : "snapshot";
  return (
    <div data-testid="preview-link" aria-live="polite">
      <InsetPanel className="gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Text bold as="span">
              {t("siteSettings.previews.result")}
            </Text>
            <Badge variant={kind === "live" ? "info" : "secondary"}>
              {t(`siteSettings.previews.showing.${kind}`)}
            </Badge>
          </div>
          {link.url && (
            <LinkButton href={link.url} external variant="secondary" size="sm">
              {t("siteSettings.previews.openLink")}
            </LinkButton>
          )}
        </div>
        {link.url ? (
          <ClipboardText
            size="base"
            text={link.url}
            tooltip={{ text: t("common.copy"), copiedText: t("common.copied") }}
          />
        ) : (
          <>
            <Banner
              variant="alert"
              size="sm"
              icon={<Warning weight="fill" />}
              title={t("siteSettings.previews.noDomainTitle")}
              description={t("siteSettings.previews.noDomainDescription")}
            />
            <div className="grid gap-1.5">
              <Text size="sm" bold as="span">
                {t("siteSettings.previews.token")}
              </Text>
              <ClipboardText
                size="base"
                text={link.token}
                tooltip={{ text: t("common.copy"), copiedText: t("common.copied") }}
              />
            </div>
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Tooltip content={absoluteTime(link.expiresAt, locale)}>
            <Text variant="secondary" size="sm" as="span">
              {t("siteSettings.previews.expires", {
                when: formatDate(locale, link.expiresAt, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              })}
            </Text>
          </Tooltip>
          <Text variant="secondary" size="sm" as="span">
            {t("siteSettings.previews.opens", { path: link.path })}
          </Text>
        </div>
      </InsetPanel>
    </div>
  );
}

/** The snapshots a link can show: folded ones have no content, so they are left out, with a note. */
export function PreviewSnapshotSelect({
  site,
  value,
  onChange,
  error,
}: {
  site: Site;
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  error: string | undefined;
}) {
  const { t, locale } = useI18n("history");
  const snapshots = useQuery({
    queryKey: ["snapshots", site.id],
    queryFn: () => api.snapshots.list(site.id),
  });
  const whole = snapshots.data?.filter((s) => !foldTarget(s));
  const items = Object.fromEntries(
    (whole ?? []).map((s) => [
      s.id,
      snapshotLabel(s, s.id === site.publishedSnapshotId, locale, t("siteSettings.previews.live")),
    ]),
  );
  const description = () => {
    if (whole?.length === 0) return t("siteSettings.previews.noSnapshots");
    return whole && whole.length < (snapshots.data?.length ?? 0)
      ? t("history.previews")
      : undefined;
  };
  return (
    <Select
      label={t("siteSettings.previews.snapshot")}
      placeholder={t("siteSettings.previews.snapshotPlaceholder")}
      value={value ?? null}
      onValueChange={(v) => onChange(v ? String(v) : undefined)}
      items={items}
      loading={snapshots.isPending}
      disabled={whole?.length === 0}
      description={description()}
      error={error}
    />
  );
}
