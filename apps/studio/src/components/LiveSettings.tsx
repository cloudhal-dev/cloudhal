/**
 * Site settings › Live presence (RFC-0058 §11, phases A7 and B3): the site's `live` setting, `off`
 * (the default, Studio as before), `presence` (who else is on a page or article, in lists and on
 * the dashboard) or `coordination` (presence, plus claims, planned work, Stop and Take over). Saved with `rev` (CAS, 409 `conflict`) by Administrators (`site:settings`); turning
 * it off is the live workspace's own rollback.
 */
import { Badge, Banner, Button, Radio, SkeletonLine } from "@cloudhal/ui";
import { LockSimple, Tray, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { api, isNotEnabled, type LiveLevel } from "../lib/api.ts";
import { apiErrorText, isConflict } from "../lib/api-errors.ts";
import { restartLive } from "../lib/use-live.ts";
import { ConflictBanner } from "./ConflictBanner.tsx";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useGate } from "./useMe.ts";

/** The section's id in the settings table of contents (`#live` deep links land here). */
export const LIVE_SETTINGS_SECTION = "live";

const CHOICES: readonly LiveLevel[] = ["off", "presence", "coordination"];
const BADGES = { off: "secondary", presence: "success", coordination: "success" } as const;

const liveKey = (siteId: string) => ["live", siteId, "settings"] as const;
const isChoice = (value: string | undefined): value is LiveLevel =>
  (CHOICES as readonly (string | undefined)[]).includes(value);

type Loaded = Awaited<ReturnType<typeof api.live.settings>>;

function useSaveLevel(siteId: string) {
  const t = useT("presence");
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: { live: LiveLevel; rev: number }) => api.live.saveSettings(siteId, body),
    onSuccess: ({ settings }) => {
      qc.setQueryData<Loaded>(liveKey(siteId), (old) => ({
        levels: old?.levels ?? [...CHOICES],
        settings,
      }));
      // Open rooms and lobbies join again, so the new level shows without a reload.
      restartLive();
      toast.success(t("presence.settings.saved"), t("common.rev", { rev: settings.rev }));
    },
  });
}

export function LiveSettingsSection({ siteId }: { siteId: string }) {
  const t = useT("presence");
  const gate = useGate("settings.write");
  const query = useQuery({
    queryKey: liveKey(siteId),
    queryFn: () => api.live.settings(siteId),
    enabled: gate.allowed,
    retry: false,
  });
  const title = t("presence.settings.title");
  if (query.data) return <LiveSettingsEditor siteId={siteId} loaded={query.data} query={query} />;
  return (
    <SettingsSection id={LIVE_SETTINGS_SECTION} title={title}>
      {!gate.allowed ? (
        <Banner
          variant="secondary"
          icon={<LockSimple weight="fill" />}
          title={t("presence.settings.noAccessTitle")}
          description={gate.reason}
        />
      ) : isNotEnabled(query.error) ? (
        <Banner
          variant="secondary"
          icon={<Tray weight="fill" />}
          title={t("presence.settings.unavailableTitle")}
          description={t("presence.settings.unavailableDescription")}
        />
      ) : query.error ? (
        <ErrorBanner
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <SkeletonLine />
      )}
    </SettingsSection>
  );
}

function LiveSettingsEditor({
  siteId,
  loaded,
  query,
}: {
  siteId: string;
  loaded: Loaded;
  query: { isFetching: boolean; refetch: () => unknown };
}) {
  const t = useT("presence");
  const save = useSaveLevel(siteId);
  const saved = loaded.settings.live;
  const [choice, setChoice] = useState<string>(saved);
  // The draft follows the saved value (our save, or "Load latest" after a conflict).
  useEffect(() => setChoice(saved), [saved]);
  const dirty = choice !== saved;
  const levels = CHOICES.filter((c) => loaded.levels.includes(c));
  const discard = () => {
    setChoice(saved);
    save.reset();
  };
  return (
    <SettingsSection
      id={LIVE_SETTINGS_SECTION}
      title={t("presence.settings.title")}
      description={t("presence.settings.description")}
      aside={
        isChoice(saved) ? (
          <Badge variant={BADGES[saved]}>{t(`presence.settings.badges.${saved}`)}</Badge>
        ) : undefined
      }
      footer={
        <>
          {dirty && (
            <Button variant="ghost" disabled={save.isPending} onClick={discard}>
              {t("common.discard")}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!dirty || !isChoice(choice)}
            loading={save.isPending}
            onClick={() => {
              if (isChoice(choice)) save.mutate({ live: choice, rev: loaded.settings.rev });
            }}
          >
            {t("common.saveChanges")}
          </Button>
        </>
      }
    >
      {save.error &&
        (isConflict(save.error) ? (
          <ConflictBanner
            reloading={query.isFetching}
            onReload={() => {
              save.reset();
              void query.refetch();
            }}
          />
        ) : (
          <Banner
            variant="error"
            size="sm"
            icon={<WarningCircle weight="fill" />}
            title={t("presence.settings.failed")}
            description={apiErrorText(t, save.error)}
          />
        ))}
      <Radio.Group
        legend={t("presence.settings.legend")}
        appearance="card"
        value={choice}
        onValueChange={(v) => setChoice(String(v))}
      >
        {levels.map((c) => (
          <Radio.Item
            key={c}
            value={c}
            label={t(`presence.settings.choices.${c}`)}
            description={t(`presence.settings.hints.${c}`)}
          />
        ))}
      </Radio.Group>
    </SettingsSection>
  );
}
