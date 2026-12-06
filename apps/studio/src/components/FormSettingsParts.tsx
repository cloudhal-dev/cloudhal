/**
 * Site settings › Forms: the parts beside the destinations — the write-only Turnstile secret, the
 * fresh sign-in banner and the privacy snippet (RFC-0057 §7 "the notices").
 */
import { dateTimeFormat } from "@cloudhal/messages/format";
import {
  Badge,
  Banner,
  Button,
  DirectionalIcon,
  InsetPanel,
  SensitiveInput,
  Tabs,
  Text,
} from "@cloudhal/ui";
import { Copy, Info, SignIn, Trash } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  LOCALE_LIST,
  LOCALES,
  type Locale,
  translate,
  useI18n,
  useMessages,
} from "../i18n/index.tsx";
import { api, type FormSecretInfo } from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { authClient } from "../lib/auth.ts";
import { useToast } from "./Toast.ts";

/** The Turnstile secret: write-only; Studio shows "Saved" with the date and never reads it back. */
export function FormTurnstileSecret({
  siteId,
  info,
  canStore,
  disabled,
  title,
  onChanged,
}: {
  siteId: string;
  info: FormSecretInfo | null;
  canStore: boolean;
  disabled: boolean;
  title: string | undefined;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n("formsSettings");
  const toast = useToast();
  const [replacing, setReplacing] = useState(false);
  const [value, setValue] = useState("");
  const save = useMutation({
    mutationFn: () => api.forms.setTurnstileSecret(siteId, value.trim()),
    onSuccess: () => {
      setValue("");
      setReplacing(false);
      toast.success(t("formsSettings.protection.secretSavedToast"));
      onChanged();
    },
    onError: (e) => toast.error(t("formsSettings.protection.secretFailed"), apiErrorText(t, e)),
  });
  const remove = useMutation({
    mutationFn: () => api.forms.deleteTurnstileSecret(siteId),
    onSuccess: () => {
      toast.success(t("formsSettings.protection.secretRemovedToast"));
      onChanged();
    },
    onError: (e) => toast.error(t("formsSettings.protection.secretFailed"), apiErrorText(t, e)),
  });
  if (!canStore)
    return (
      <Banner
        variant="secondary"
        size="sm"
        icon={<Info weight="fill" />}
        title={t("formsSettings.protection.secret")}
        description={t("formsSettings.secret.keyMissing")}
      />
    );
  if (info && !replacing)
    return (
      <div className="grid gap-1.5" data-testid="forms-turnstile-secret" data-state="saved">
        <Text bold as="span">
          {t("formsSettings.protection.secret")}
        </Text>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success" appearance="dot">
            {t("formsSettings.protection.secretSavedOn", {
              date: dateTimeFormat(locale, { dateStyle: "medium" }).format(
                new Date(info.updatedAt),
              ),
            })}
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            title={title}
            onClick={() => setReplacing(true)}
          >
            {t("formsSettings.protection.secretReplace")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash />}
            loading={remove.isPending}
            disabled={disabled}
            title={title}
            onClick={() => remove.mutate()}
          >
            {t("formsSettings.protection.secretRemove")}
          </Button>
        </div>
      </div>
    );
  return (
    <div className="grid gap-2" data-testid="forms-turnstile-secret" data-state="empty">
      <SensitiveInput
        label={t("formsSettings.protection.secret")}
        description={
          info
            ? t("formsSettings.protection.secretHint")
            : t("formsSettings.protection.needsSecret")
        }
        value={value}
        onValueChange={setValue}
        autoComplete="off"
        className="w-full"
        disabled={disabled}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={save.isPending}
          disabled={disabled || value.trim() === ""}
          title={title}
          onClick={() => save.mutate()}
        >
          {t("formsSettings.protection.secretSave")}
        </Button>
        {info && (
          <Button variant="ghost" size="sm" onClick={() => setReplacing(false)}>
            {t("common.cancel")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** `fresh_sign_in_required`: sign out, then back to this section after signing in. */
export function FreshSignInBanner() {
  const { t } = useI18n("formsSettings");
  const navigate = useNavigate();
  const back = `${window.location.pathname}${window.location.search}#forms`;
  return (
    <div role="alert" data-testid="forms-fresh-sign-in">
      <Banner
        variant="alert"
        icon={<Info weight="fill" />}
        title={t("formsSettings.freshSignIn.title")}
        description={t("formsSettings.freshSignIn.description")}
        action={
          <Banner.Action
            variant="secondary"
            icon={<DirectionalIcon icon={SignIn} />}
            onClick={async () => {
              await authClient.signOut();
              await navigate({ to: "/login", search: { redirect: back } });
            }}
          >
            {t("formsSettings.freshSignIn.action")}
          </Banner.Action>
        }
      />
    </div>
  );
}

/** The privacy snippet for the page a Form's `privacyHref` links to, in any Studio language. */
export function FormsNotice({ turnstile }: { turnstile: boolean }) {
  const { t, locale } = useI18n("formsSettings");
  useMessages(["formsSettings"], LOCALE_LIST);
  const toast = useToast();
  const [language, setLanguage] = useState<Locale>(locale);
  const heading = translate(language, "formsSettings.notice.heading");
  const paragraphs = [
    translate(language, "formsSettings.notice.base"),
    ...(turnstile ? [translate(language, "formsSettings.notice.turnstile")] : []),
  ];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${heading}\n\n${paragraphs.join(" ")}`);
      toast.success(t("formsSettings.notice.copied"));
    } catch (e) {
      toast.error(t("errors.title"), apiErrorText(t, e));
    }
  };
  return (
    <div
      className="grid min-w-0 grid-cols-1 gap-3 border-kumo-hairline border-t pt-5"
      data-testid="forms-notice"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-[1_1_16rem] gap-1.5">
          <Text bold as="h3">
            {t("formsSettings.notice.title")}
          </Text>
          <Text variant="secondary" size="sm">
            {t("formsSettings.notice.hint")}
          </Text>
        </div>
        <fieldset className="min-w-0 overflow-x-auto">
          <legend className="sr-only">{t("formsSettings.notice.languages")}</legend>
          <Tabs
            variant="segmented"
            size="sm"
            value={language}
            onValueChange={(v) => setLanguage(v as Locale)}
            tabs={(Object.keys(LOCALES) as Locale[]).map((l) => ({ value: l, label: LOCALES[l] }))}
          />
        </fieldset>
      </div>
      <InsetPanel variant="recessed" label={t("formsSettings.notice.title")}>
        <div lang={language} className="grid gap-1.5">
          <Text bold>{heading}</Text>
          {paragraphs.map((p) => (
            <Text key={p}>{p}</Text>
          ))}
        </div>
      </InsetPanel>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="secondary" size="sm">
          {t("formsSettings.notice.legal")}
        </Text>
        <Button variant="secondary" size="sm" icon={<Copy />} onClick={() => void copy()}>
          {t("formsSettings.notice.copy")}
        </Button>
      </div>
    </div>
  );
}
