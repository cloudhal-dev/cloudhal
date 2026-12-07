/**
 * Site settings › Form notices (RFC-0053 §7, P8b): why the site asks and what it does with the
 * answers, one notice per Form purpose in every site language. A Form that asks for an email, a
 * phone number or a name can't be published while its purpose has no notice; the site draws the
 * notice above the send button and each delivered post names its version. Saved on the Site
 * (PUT with `rev`, `settings.write`); the store raises a notice's version when its text changes.
 */
import type { Site } from "@cloudhal/core-contracts";
import { Badge, Banner, Button, InputArea, Select, SkeletonLine, Text } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { formatList, useI18n } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { apiErrorText, isConflict } from "../lib/api-errors.ts";
import {
  MAX_NOTICE,
  missingLanguages,
  NOTICE_PURPOSES,
  type NoticePurpose,
  type NoticeTexts,
  noticesDirty,
  noticesOf,
  noticeVersion,
  tooLong,
  withNotices,
} from "../lib/form-notices.ts";
import { languageName } from "../lib/languages.ts";
import { BrowserAgentsSettingsSection } from "./BrowserAgentsSettings.tsx";
import { FormSettingsSection } from "./FormSettings.tsx";
import { ReadOnly } from "./Gating.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useGate } from "./useMe.ts";

/** The section's id in the settings table of contents. */
export const FORM_NOTICES_SECTION = "form-notices";

interface FieldProps {
  site: Site;
  texts: NoticeTexts;
  purpose: NoticePurpose;
  language: string;
  tried: boolean;
  onChange: (value: string) => void;
}

/** One purpose's notice in the language being edited, with its version and missing languages. */
function NoticeField({ site, texts, purpose, language, tried, onChange }: FieldProps) {
  const { t, locale } = useI18n("formsSettings");
  const value = texts[purpose][language] ?? "";
  const version = noticeVersion(site, purpose);
  const missing = missingLanguages(texts, purpose, site.locales);
  const long = value.trim().length > MAX_NOTICE;
  return (
    <div className="grid gap-1.5" data-testid={`form-notice-${purpose}`}>
      <InputArea
        label={
          <span className="inline-flex flex-wrap items-center gap-2">
            {t("formsSettings.notices.purpose", { purpose })}
            {version !== undefined && (
              <Badge variant="neutral">{t("formsSettings.notices.version", { version })}</Badge>
            )}
          </span>
        }
        description={t("formsSettings.notices.count", {
          count: value.trim().length,
          max: MAX_NOTICE,
        })}
        error={long && tried ? t("formsSettings.notices.tooLong", { max: MAX_NOTICE }) : undefined}
        value={value}
        onValueChange={onChange}
        autoResize
        className="w-full"
      />
      {missing.length > 0 && (
        <Text variant="secondary" size="sm">
          {t("formsSettings.notices.missing", {
            languages: formatList(
              locale,
              missing.map((l) => languageName(locale, l)),
            ),
          })}
        </Text>
      )}
    </div>
  );
}

/** The draft of every purpose's notice, and its save. */
function useNoticesDraft(siteId: string) {
  const { t } = useI18n("formsSettings");
  const qc = useQueryClient();
  const toast = useToast();
  const site = useQuery({ queryKey: ["site", siteId], queryFn: () => api.sites.get(siteId) });
  const [texts, setTexts] = useState<NoticeTexts>();
  useEffect(() => {
    if (site.data) setTexts(noticesOf(site.data));
  }, [site.data]);
  const save = useMutation({
    mutationFn: (next: NoticeTexts) => api.sites.update(withNotices(site.data as Site, next)),
    onSuccess: (saved) => {
      qc.setQueryData(["site", siteId], saved);
      toast.success(t("formsSettings.notices.saved"));
    },
  });
  return { site, texts, setTexts, save };
}

export function FormNoticesSection({ siteId }: { siteId: string }) {
  const { t, locale } = useI18n("formsSettings");
  const gate = useGate("settings.write");
  const { site, texts, setTexts, save } = useNoticesDraft(siteId);
  const [chosen, setLanguage] = useState<string>();
  const [tried, setTried] = useState(false);
  const title = t("formsSettings.notices.title");
  if (!site.data || !texts)
    return (
      <SettingsSection id={FORM_NOTICES_SECTION} title={title}>
        <SkeletonLine />
      </SettingsSection>
    );
  const data = site.data;
  const language = chosen && data.locales.includes(chosen) ? chosen : data.defaultLocale;
  const dirty = noticesDirty(data, texts);
  const submit = () => {
    setTried(true);
    if (!dirty || !gate.allowed || tooLong(texts).length > 0) return;
    save.mutate(texts, { onSuccess: () => setTried(false) });
  };
  const edit = (purpose: NoticePurpose, value: string) =>
    setTexts({ ...texts, [purpose]: { ...texts[purpose], [language]: value } });
  return (
    <SettingsSection
      id={FORM_NOTICES_SECTION}
      title={title}
      description={t("formsSettings.notices.description")}
      footer={
        <>
          {dirty && (
            <Button
              variant="ghost"
              onClick={() => {
                setTried(false);
                setTexts(noticesOf(data));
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
            onClick={submit}
            data-testid="form-notices-save"
          >
            {t("common.saveChanges")}
          </Button>
        </>
      }
    >
      {save.error && (
        <Banner
          variant="error"
          icon={<WarningCircle weight="fill" />}
          title={t("formsSettings.notices.failed")}
          description={
            isConflict(save.error)
              ? t("siteSettings.conflictDescription")
              : apiErrorText(t, save.error)
          }
        />
      )}
      <ReadOnly reason={gate.reason} className="grid min-w-0 gap-5">
        {data.locales.length > 1 && (
          <Select
            label={t("formsSettings.notices.language")}
            value={language}
            onValueChange={(v) => setLanguage(String(v))}
            items={Object.fromEntries(data.locales.map((l) => [l, languageName(locale, l)]))}
            className="w-full"
          />
        )}
        {NOTICE_PURPOSES.map((purpose) => (
          <NoticeField
            key={purpose}
            site={data}
            texts={texts}
            purpose={purpose}
            language={language}
            tried={tried}
            onChange={(v) => edit(purpose, v)}
          />
        ))}
      </ReadOnly>
    </SettingsSection>
  );
}

/**
 * Site settings' forms sections: where posts go, what readers are told, then whether readers'
 * browser agents may fill the forms (and search the site) as tools (RFC-0056 §3).
 */
export function FormSections({ siteId }: { siteId: string }) {
  return (
    <>
      <FormSettingsSection siteId={siteId} />
      <FormNoticesSection siteId={siteId} />
      <BrowserAgentsSettingsSection siteId={siteId} />
    </>
  );
}
