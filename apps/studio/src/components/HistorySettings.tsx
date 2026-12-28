/**
 * Site settings › Snapshot history (RFC-0059 §4.4, #889): whether the automatic snapshots of an
 * agent's session fold into its last one, and after how many days (`Site.history.squash`, off by
 * default). Saved on the Site (PUT with `rev`, `settings.write`); switching it on or shortening the
 * days asks first, because the content of what folds is gone for good.
 */
import type { Site } from "@cloudhal/core-contracts";
import { Badge, Banner, Button, Input, SkeletonLine, Switch, Text } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { apiErrorText, isConflict } from "../lib/api-errors.ts";
import {
  foldsMore,
  parseSquashDays,
  SQUASH_DEFAULT_DAYS,
  SQUASH_MAX_DAYS,
  squashDaysOf,
  withSquash,
} from "../lib/history-settings.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { ConflictBanner } from "./ConflictBanner.tsx";
import { ReadOnly } from "./Gating.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useGate } from "./useMe.ts";

/** The section's id in the settings table of contents (`#history` deep links land here). */
export const HISTORY_SETTINGS_SECTION = "history";

const FACTS = ["folds", "keeps", "lost", "stays"] as const;

/** The days to save; undefined switches folding off. */
type Days = number | undefined;

function useSaveDays(siteId: string) {
  const t = useT("history");
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ site, days }: { site: Site; days: Days }) =>
      api.sites.update(withSquash(site, days)),
    onSuccess: async (saved) => {
      qc.setQueryData(["site", siteId], saved);
      toast.success(t("history.settings.saved"), t("common.rev", { rev: saved.rev }));
      await qc.invalidateQueries({ queryKey: ["sites"] });
    },
  });
}

/** What folds, what never does, what is lost and what stays: read before switching it on. */
function Facts() {
  const t = useT("history");
  return (
    <dl className="grid gap-4 border-kumo-hairline border-t pt-4">
      {FACTS.map((fact) => (
        <div key={fact} className="grid gap-1">
          <dt>
            <Text bold as="span">
              {t(`history.settings.facts.${fact}.title`)}
            </Text>
          </dt>
          <dd>
            <Text variant="secondary" size="sm" as="span">
              {t(`history.settings.facts.${fact}.text`)}
            </Text>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Asks before more snapshots fold; stays mounted, `days` undefined closes it. */
function ConfirmFolding({
  saved,
  days,
  busy,
  onClose,
  onConfirm,
}: {
  saved: Days;
  days: Days;
  busy: boolean;
  onClose: () => void;
  onConfirm: (days: number) => void;
}) {
  const t = useT("history");
  const shown = days ?? SQUASH_DEFAULT_DAYS;
  return (
    <ConfirmDialog
      open={days !== undefined}
      onOpenChange={(o) => !o && onClose()}
      title={t("history.settings.confirm.title", { days: shown })}
      description={t("history.settings.confirm.description")}
      detail={
        saved === undefined
          ? t("history.settings.confirm.first")
          : t("history.settings.confirm.sooner", { days: saved })
      }
      confirmLabel={
        saved === undefined
          ? t("history.settings.confirm.switchOn")
          : t("history.settings.confirm.shorten", { days: shown })
      }
      busy={busy}
      onConfirm={() => days !== undefined && onConfirm(days)}
    />
  );
}

export function HistorySettingsSection({ siteId }: { siteId: string }) {
  const t = useT("history");
  const site = useQuery({ queryKey: ["site", siteId], queryFn: () => api.sites.get(siteId) });
  if (site.data)
    return (
      <HistorySettingsForm
        site={site.data}
        reloading={site.isFetching}
        onReload={() => void site.refetch()}
      />
    );
  return (
    <SettingsSection id={HISTORY_SETTINGS_SECTION} title={t("history.settings.title")}>
      <SkeletonLine />
    </SettingsSection>
  );
}

function HistorySettingsForm({
  site,
  reloading,
  onReload,
}: {
  site: Site;
  reloading: boolean;
  onReload: () => void;
}) {
  const t = useT("history");
  const gate = useGate("settings.write");
  const save = useSaveDays(site.id);
  const saved = squashDaysOf(site);
  const [on, setOn] = useState(saved !== undefined);
  const [text, setText] = useState(String(saved ?? SQUASH_DEFAULT_DAYS));
  const [confirming, setConfirming] = useState<Days>();
  const reset = () => {
    setOn(saved !== undefined);
    setText(String(saved ?? SQUASH_DEFAULT_DAYS));
    setConfirming(undefined);
  };
  // The draft follows the saved value (our save, or "Load latest" after a conflict).
  useEffect(reset, [saved]);
  const typed = parseSquashDays(text);
  const valid = !on || typed !== undefined;
  const next = on ? typed : undefined;
  const dirty = on !== (saved !== undefined) || (on && next !== saved);
  const write = (days: Days) =>
    save.mutate({ site, days }, { onSettled: () => setConfirming(undefined) });
  const submit = () => {
    if (!dirty || !valid || !gate.allowed || save.isPending) return;
    if (foldsMore(saved, next)) setConfirming(next);
    else write(next);
  };
  return (
    <SettingsSection
      id={HISTORY_SETTINGS_SECTION}
      title={t("history.settings.title")}
      description={t("history.settings.description")}
      aside={
        saved === undefined ? (
          <Badge variant="secondary">{t("history.settings.badges.off")}</Badge>
        ) : (
          <Badge variant="success">{t("history.settings.badges.on", { days: saved })}</Badge>
        )
      }
      footer={
        <>
          {dirty && (
            <Button
              variant="ghost"
              disabled={save.isPending}
              onClick={() => {
                reset();
                save.reset();
              }}
            >
              {t("common.discard")}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!dirty || !valid || !gate.allowed}
            title={gate.reason}
            loading={save.isPending}
            onClick={submit}
          >
            {t("common.saveChanges")}
          </Button>
        </>
      }
    >
      {save.error &&
        (isConflict(save.error) ? (
          <ConflictBanner
            reloading={reloading}
            onReload={() => {
              save.reset();
              onReload();
            }}
          />
        ) : (
          <Banner
            variant="error"
            size="sm"
            icon={<WarningCircle weight="fill" />}
            title={t("history.settings.failed")}
            description={apiErrorText(t, save.error)}
          />
        ))}
      {/* Below Administrator (DESIGN.md §2s) the setting is read, never changed. */}
      <ReadOnly reason={gate.reason} className="grid min-w-0 gap-4">
        <div className="grid gap-1.5">
          <Switch
            label={t("history.settings.switch")}
            checked={on}
            disabled={gate.reason !== undefined}
            title={gate.reason}
            onCheckedChange={setOn}
          />
          {!on && (
            <Text variant="secondary" size="sm">
              {t("history.settings.switchHint")}
            </Text>
          )}
        </div>
        {on && (
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={SQUASH_MAX_DAYS}
            label={t("history.settings.days")}
            description={t("history.settings.daysHint")}
            error={valid ? undefined : t("history.settings.daysHint")}
            value={text}
            onValueChange={(v: string) => setText(v)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            className="w-full"
          />
        )}
      </ReadOnly>
      <Facts />
      <ConfirmFolding
        saved={saved}
        days={confirming}
        busy={save.isPending}
        onClose={() => setConfirming(undefined)}
        onConfirm={write}
      />
    </SettingsSection>
  );
}
