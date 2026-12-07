/**
 * Site settings › Browser agents (RFC-0056 §3, #549): whether the site offers tools to the browser
 * agents its readers use (`Site.agents.webmcp`). Three choices in a `Radio.Group`, because the
 * setting has three states: the deployment's setting (no value of its own), on, or off. Saved on
 * the Site (PUT with `rev`, `settings.write`); the site changes at its next publish.
 */
import type { Site } from "@cloudhal/core-contracts";
import { Badge, Banner, Button, Link, Radio, SkeletonLine, Text } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { apiErrorText, isConflict } from "../lib/api-errors.ts";
import {
  BROWSER_AGENTS_DOCS_URL,
  WEBMCP_CHOICES,
  type WebmcpChoice,
  webmcpChoiceOf,
  withWebmcp,
} from "../lib/browser-agents.ts";
import { ConflictBanner } from "./ConflictBanner.tsx";
import { ReadOnly } from "./Gating.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useGate } from "./useMe.ts";

/** The section's id in the settings table of contents. */
export const BROWSER_AGENTS_SECTION = "browser-agents";

const BADGES = { deployment: "outline", on: "success", off: "secondary" } as const;

function useSaveChoice(siteId: string) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ site, choice }: { site: Site; choice: WebmcpChoice }) =>
      api.sites.update(withWebmcp(site, choice)),
    onSuccess: async (saved) => {
      qc.setQueryData(["site", siteId], saved);
      toast.success(t("siteSettings.browserAgents.saved"), t("common.rev", { rev: saved.rev }));
      await qc.invalidateQueries({ queryKey: ["sites"] });
    },
  });
}

export function BrowserAgentsSettingsSection({ siteId }: { siteId: string }) {
  const t = useT();
  const gate = useGate("settings.write");
  const site = useQuery({ queryKey: ["site", siteId], queryFn: () => api.sites.get(siteId) });
  const save = useSaveChoice(siteId);
  const saved = site.data ? webmcpChoiceOf(site.data) : undefined;
  const [choice, setChoice] = useState<WebmcpChoice | undefined>(saved);
  // The draft follows the saved value (our save, or "Load latest" after a conflict).
  useEffect(() => setChoice(saved), [saved]);
  const title = t("siteSettings.browserAgents.title");
  if (!site.data || !saved || !choice)
    return (
      <SettingsSection id={BROWSER_AGENTS_SECTION} title={title}>
        <SkeletonLine />
      </SettingsSection>
    );
  const data = site.data;
  const dirty = choice !== saved;
  return (
    <SettingsSection
      id={BROWSER_AGENTS_SECTION}
      title={title}
      description={t("siteSettings.browserAgents.description")}
      aside={
        <Badge variant={BADGES[saved]}>{t(`siteSettings.browserAgents.badges.${saved}`)}</Badge>
      }
      footer={
        <>
          {dirty && (
            <Button
              variant="ghost"
              disabled={save.isPending}
              onClick={() => {
                setChoice(saved);
                save.reset();
              }}
            >
              {t("common.discard")}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!dirty || !gate.allowed}
            title={gate.reason}
            loading={save.isPending}
            onClick={() => save.mutate({ site: data, choice })}
          >
            {t("common.saveChanges")}
          </Button>
        </>
      }
    >
      {save.error &&
        (isConflict(save.error) ? (
          <ConflictBanner
            reloading={site.isFetching}
            onReload={() => {
              save.reset();
              void site.refetch();
            }}
          />
        ) : (
          <Banner
            variant="error"
            size="sm"
            icon={<WarningCircle weight="fill" />}
            title={t("siteSettings.browserAgents.failed")}
            description={apiErrorText(t, save.error)}
          />
        ))}
      {/* Below Administrator (DESIGN.md §2s): a read-only fieldset, and the group disabled too,
          since Base UI's radios are spans a native fieldset does not disable. */}
      <ReadOnly reason={gate.reason} className="grid min-w-0">
        <Radio.Group
          legend={t("siteSettings.browserAgents.legend")}
          appearance="card"
          value={choice}
          disabled={gate.reason !== undefined}
          onValueChange={(v) => setChoice(v as WebmcpChoice)}
        >
          {WEBMCP_CHOICES.map((c) => (
            <Radio.Item
              key={c}
              value={c}
              label={t(`siteSettings.browserAgents.choices.${c}`)}
              description={t(`siteSettings.browserAgents.hints.${c}`)}
            />
          ))}
        </Radio.Group>
      </ReadOnly>
      <div className="grid gap-1.5">
        <Text variant="secondary" size="sm">
          {t("siteSettings.browserAgents.publishHint")}
        </Text>
        <Text size="sm">
          <Link href={BROWSER_AGENTS_DOCS_URL} target="_blank" rel="noopener noreferrer">
            {t("siteSettings.browserAgents.docs")} <Link.ExternalIcon />
          </Link>
        </Text>
      </div>
    </SettingsSection>
  );
}
