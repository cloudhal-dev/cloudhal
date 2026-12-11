/**
 * Site settings › Live presence (RFC-0058 §11, phases A7, B3, B6 and D7): the site's `live`
 * setting, `off` (the default, Studio as before), `presence` (who else is on a page or article, in
 * lists and on the dashboard), `coordination` (presence, plus claims, planned work, Stop and Take
 * over) or `bodies` (all of that, and article bodies edited together live: carets, steps saved as
 * they go; offered where the server lists it), and `maxAgents` (agent identities per person per document, §6a.7: the Owner's to change,
 * read-only for everyone else). Saved with `rev` (CAS, 409 `conflict`) by Administrators
 * (`site:settings`); turning it off is the live workspace's own rollback.
 */
import { Badge, Banner, Button, Input, Radio, SkeletonLine } from "@cloudhal/ui";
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
import { useGate, useMe } from "./useMe.ts";

/** The section's id in the settings table of contents (`#live` deep links land here). */
export const LIVE_SETTINGS_SECTION = "live";

const CHOICES: readonly LiveLevel[] = ["off", "presence", "coordination", "bodies"];
const BADGES = {
  off: "secondary",
  presence: "success",
  coordination: "success",
  bodies: "success",
} as const;

const liveKey = (siteId: string) => ["live", siteId, "settings"] as const;
const isChoice = (value: string | undefined): value is LiveLevel =>
  (CHOICES as readonly (string | undefined)[]).includes(value);

/** The server's default and range for `maxAgents` (§6a.7). */
const MAX_AGENTS_DEFAULT = 50;
const MAX_AGENTS_LIMIT = 1000;
const agentsValid = (value: string): boolean =>
  /^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= MAX_AGENTS_LIMIT;

type SaveBody = { live: LiveLevel; rev: number; maxAgents?: number };

type Loaded = Awaited<ReturnType<typeof api.live.settings>>;

function useSaveLevel(siteId: string) {
  const t = useT("presence");
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: SaveBody) => api.live.saveSettings(siteId, body),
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
  const role = useMe().data?.role;
  // The Owner's to change; a server without roles lets the server decide.
  const ownerOnly = role !== undefined && role !== null && role !== "owner";
  const saved = loaded.settings.live;
  const savedAgents = String(loaded.settings.maxAgents ?? MAX_AGENTS_DEFAULT);
  const [choice, setChoice] = useState<string>(saved);
  const [agents, setAgents] = useState(savedAgents);
  // The draft follows the saved value (our save, or "Load latest" after a conflict).
  useEffect(() => setChoice(saved), [saved]);
  useEffect(() => setAgents(savedAgents), [savedAgents]);
  const agentsChanged = agents !== savedAgents;
  const dirty = choice !== saved || agentsChanged;
  const levels = CHOICES.filter((c) => loaded.levels.includes(c));
  const discard = () => {
    setChoice(saved);
    setAgents(savedAgents);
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
            disabled={!dirty || !isChoice(choice) || !agentsValid(agents)}
            loading={save.isPending}
            onClick={() => {
              if (!isChoice(choice)) return;
              const body: SaveBody = { live: choice, rev: loaded.settings.rev };
              if (agentsChanged) body.maxAgents = Number(agents);
              save.mutate(body);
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
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_AGENTS_LIMIT}
        label={t("presence.settings.maxAgents")}
        description={
          ownerOnly ? t("presence.settings.maxAgentsOwner") : t("presence.settings.maxAgentsHint")
        }
        value={agents}
        onValueChange={(v: string) => setAgents(v)}
        readOnly={ownerOnly}
        error={agentsValid(agents) ? undefined : t("presence.settings.maxAgentsHint")}
        className="w-full"
        data-live-max-agents
      />
    </SettingsSection>
  );
}
