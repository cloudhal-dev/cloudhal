import {
  Badge,
  Banner,
  Button,
  Input,
  Radio,
  SkeletonLine,
  Switch,
  TagInput,
  Text,
} from "@cloudhal/ui";
import {
  ArrowClockwise,
  Info,
  LockSimple,
  ShieldCheck,
  Tray,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { api, errorCode, type FormSettingsPatch, isNotEnabled } from "../lib/api.ts";
import { apiErrorText, isConflict } from "../lib/api-errors.ts";
import { cleanWords } from "../lib/comment-settings.ts";
import {
  type FormsForm,
  formOf,
  formProblems,
  isDirty,
  MAX_RATE,
  patchOf,
  rebase,
} from "../lib/form-settings.ts";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { FormDestinations } from "./FormDestinations.tsx";
import { FormsNotice, FormTurnstileSecret, FreshSignInBanner } from "./FormSettingsParts.tsx";
import { ReadOnly } from "./Gating.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useGate, useMe } from "./useMe.ts";

/** The section's id in the settings table of contents (`#forms` deep links land here). */
export const FORM_SETTINGS_SECTION = "forms";

export const formSettingsKey = (siteId: string) => ["forms", siteId, "settings"] as const;

function SwitchField({
  label,
  hint,
  checked,
  onChange,
  disabled,
  title,
  testId,
}: {
  label: string;
  hint: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
  title: string | undefined;
  testId: string;
}) {
  return (
    <div className="grid gap-1.5" data-testid={testId} data-checked={checked ? "on" : "off"}>
      <Switch
        label={label}
        checked={checked}
        disabled={disabled}
        title={title}
        onCheckedChange={onChange}
      />
      <Text variant="secondary" size="sm">
        {hint}
      </Text>
    </div>
  );
}

type Settings = Awaited<ReturnType<typeof api.forms.settings>>;
type Problems = ReturnType<typeof formProblems>;

interface EditorProps {
  siteId: string;
  form: FormsForm;
  base: FormsForm;
  data: Settings;
  set: <K extends keyof FormsForm>(field: K, value: FormsForm[K]) => void;
  /** Shows a field's problem (after a first Save). */
  show: (p: keyof Problems) => boolean;
  dirty: boolean;
  off: boolean;
  reason: string | undefined;
  onFreshSignIn: () => void;
  refresh: () => void;
}

/** Proof of work (the default) or Turnstile with its site key and write-only secret. */
function ProtectionFields({ siteId, form, data, set, show, off, reason, refresh }: EditorProps) {
  const { t } = useI18n("formsSettings");
  return (
    <div className="grid gap-3 border-kumo-hairline border-t pt-5">
      <Radio.Group
        appearance="card"
        legend={t("formsSettings.protection.legend")}
        value={form.protection}
        onValueChange={(v) => set("protection", v === "turnstile" ? "turnstile" : "pow")}
        disabled={off}
      >
        <Radio.Item
          value="pow"
          label={
            <span className="inline-flex flex-wrap items-center gap-2">
              {t("formsSettings.protection.pow")}
              <Badge variant="success" icon={<ShieldCheck size={16} />}>
                {t("formsSettings.protection.powBadge")}
              </Badge>
            </span>
          }
          description={t("formsSettings.protection.powHint")}
        />
        <Radio.Item
          value="turnstile"
          label={t("formsSettings.protection.turnstile")}
          description={t("formsSettings.protection.turnstileHint")}
        />
      </Radio.Group>
      {form.protection === "turnstile" && (
        <div className="grid gap-4" data-testid="forms-turnstile-fields">
          <Input
            label={t("formsSettings.protection.siteKey")}
            description={t("formsSettings.protection.siteKeyHint")}
            value={form.turnstileSiteKey}
            onValueChange={(v: string) => set("turnstileSiteKey", v)}
            error={
              show("turnstileSiteKey") ? t("formsSettings.protection.siteKeyInvalid") : undefined
            }
            spellCheck={false}
            autoComplete="off"
            className="w-full font-mono"
            disabled={off}
          />
          <FormTurnstileSecret
            siteId={siteId}
            info={data.secrets.turnstile}
            canStore={data.canStoreSecrets}
            disabled={off}
            title={reason}
            onChanged={refresh}
          />
        </div>
      )}
    </div>
  );
}

/** The editable settings, in the order a person sets them up. */
function FormsEditor(props: EditorProps) {
  const { siteId, form, base, data, set, show, dirty, off, reason } = props;
  const { t } = useI18n("formsSettings");
  const saved = new Set(base.destinations.flatMap((d) => (d.id ? [d.id] : [])));
  return (
    <ReadOnly reason={reason} className="grid min-w-0 gap-5">
      <SwitchField
        testId="forms-enabled"
        label={t("formsSettings.enabled.label")}
        hint={t("formsSettings.enabled.hint")}
        checked={form.enabled}
        onChange={(on) => set("enabled", on)}
        disabled={off}
        title={reason}
      />
      {form.enabled && form.destinations.length === 0 && (
        <Banner
          variant="alert"
          size="sm"
          icon={<Warning weight="fill" />}
          title={t("formsSettings.noDestinationTitle")}
          description={t("formsSettings.noDestinationDescription")}
        />
      )}
      <FormDestinations
        siteId={siteId}
        list={form.destinations}
        saved={saved}
        dirty={dirty}
        secrets={data.secrets.webhooks}
        canStoreSecrets={data.canStoreSecrets}
        disabled={off}
        title={reason}
        onChange={(list) => set("destinations", list)}
        onFreshSignIn={props.onFreshSignIn}
        onSecret={props.refresh}
      />
      <ProtectionFields {...props} />
      <SwitchField
        testId="forms-no-script"
        label={t("formsSettings.noScript.label")}
        hint={t("formsSettings.noScript.hint")}
        checked={form.allowWithoutScript}
        onChange={(on) => set("allowWithoutScript", on)}
        disabled={off}
        title={reason}
      />
      <div className="@container">
        <div className="grid items-start gap-5 @lg:grid-cols-2">
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_RATE}
            label={t("formsSettings.rate.label")}
            description={t("formsSettings.rate.hint")}
            value={String(form.rate)}
            onValueChange={(v: string) => set("rate", v === "" ? Number.NaN : Number(v))}
            error={show("rate") ? t("formsSettings.rate.invalid") : undefined}
            className="w-full"
            disabled={off}
            data-testid="forms-rate"
          />
          <TagInput
            label={t("formsSettings.words.label")}
            description={t("formsSettings.words.hint")}
            value={form.blockedWords}
            onValueChange={(words: string[]) => set("blockedWords", cleanWords(words))}
            error={show("blockedWords") ? t("formsSettings.words.invalid") : undefined}
            className="w-full"
            disabled={off}
          />
        </div>
      </div>
    </ReadOnly>
  );
}

/** Why the last save failed: a recent sign-in, someone else's change, or the server's reason. */
function SaveProblem({
  error,
  freshSignIn,
  onConfirmed,
  onReload,
  reloading,
}: {
  error: Error | null;
  freshSignIn: boolean;
  /** RFC-0060 §8: the sign-in was renewed in place. */
  onConfirmed: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const { t } = useI18n("formsSettings");
  if (freshSignIn) return <FreshSignInBanner onConfirmed={onConfirmed} />;
  if (!error) return null;
  if (isConflict(error))
    return (
      <div role="alert">
        <Banner
          variant="alert"
          icon={<Warning weight="fill" />}
          title={t("formsSettings.conflictTitle")}
          description={t("formsSettings.conflictDescription")}
          action={
            <Banner.Action
              variant="secondary"
              icon={<ArrowClockwise />}
              onClick={onReload}
              loading={reloading}
            >
              {t("formsSettings.loadLatest")}
            </Banner.Action>
          }
        />
      </div>
    );
  return (
    <Banner
      variant="error"
      size="sm"
      icon={<WarningCircle weight="fill" />}
      title={t("formsSettings.failed")}
      description={apiErrorText(t, error)}
    />
  );
}

/** The section's status: on, off, or not available on this server. */
function FormsStatus({ unavailable, enabled }: { unavailable: boolean; enabled?: boolean }) {
  const { t } = useI18n("formsSettings");
  if (unavailable)
    return (
      <Badge variant="neutral" appearance="dot">
        {t("formsSettings.status.unavailable")}
      </Badge>
    );
  if (enabled === undefined) return null;
  return (
    <Badge variant={enabled ? "success" : "neutral"} appearance="dot">
      {t(enabled ? "formsSettings.status.on" : "formsSettings.status.off")}
    </Badge>
  );
}

function Loading() {
  const { t } = useI18n("formsSettings");
  return (
    <div className="grid gap-3" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      <SkeletonLine minWidth={30} maxWidth={45} />
      <SkeletonLine minWidth={60} maxWidth={85} />
      <SkeletonLine minWidth={50} maxWidth={70} />
    </div>
  );
}

/** The settings and their draft: the server's copy, the person's edits, and the save. */
function useFormsDraft(siteId: string, enabled: boolean) {
  const { t } = useI18n("formsSettings");
  const toast = useToast();
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: formSettingsKey(siteId),
    queryFn: () => api.forms.settings(siteId),
    enabled,
    retry: (count, error) => !isNotEnabled(error) && count < 1,
  });
  const [draft, setDraft] = useState<{ base: FormsForm; form: FormsForm }>();
  const [freshSignIn, setFreshSignIn] = useState(false);
  const latest = settings.data?.settings;
  useEffect(() => {
    if (!latest) return;
    const next = formOf(latest);
    setDraft((d) =>
      d ? { base: next, form: rebase(d.base, d.form, next) } : { base: next, form: next },
    );
  }, [latest]);
  const refresh = () => void qc.invalidateQueries({ queryKey: formSettingsKey(siteId) });
  const save = useMutation({
    mutationFn: (patch: FormSettingsPatch) =>
      api.forms.updateSettings(siteId, latest?.rev ?? 0, patch),
    onSuccess: (result) => {
      setFreshSignIn(false);
      toast.success(
        t("formsSettings.saved"),
        result.purge !== "none" ? t("formsSettings.savedPurged") : undefined,
      );
      refresh();
    },
    onError: (e) => {
      if (errorCode(e) === "fresh_sign_in_required") setFreshSignIn(true);
    },
  });
  const set = <K extends keyof FormsForm>(field: K, value: FormsForm[K]) =>
    setDraft((d) => (d ? { ...d, form: { ...d.form, [field]: value } } : d));
  return { settings, draft, setDraft, save, set, refresh, freshSignIn, setFreshSignIn };
}

/**
 * Site settings › Forms (RFC-0057 §7): accept posts, where they go (destinations, their signing
 * secrets shown once, **Send a test**), bot protection, posts without script, the rate, blocked
 * words and the privacy snippet. People only, with `site:settings` (`settings.write`); one PUT with
 * `rev`, a 409 offers the latest copy and keeps the person's other edits; a destination change
 * that needs a recent sign-in asks for one. There is no list of posts: Cloudhal keeps none.
 */
export function FormSettingsSection({ siteId }: { siteId: string }) {
  const { t } = useI18n("formsSettings");
  const me = useMe();
  const gate = useGate("settings.write");
  const { settings, draft, setDraft, save, set, refresh, freshSignIn, setFreshSignIn } =
    useFormsDraft(siteId, !me.isPending && gate.allowed);
  const [tried, setTried] = useState(false);
  const dirty = draft ? isDirty(draft.base, draft.form) : false;
  const problems = draft ? formProblems(draft.form) : {};
  const submit = () => {
    setTried(true);
    if (!draft || !dirty || !gate.allowed || Object.keys(problems).length > 0) return;
    save.mutate(patchOf(draft.base, draft.form), { onSuccess: () => setTried(false) });
  };
  const discard = () => {
    setTried(false);
    setDraft((d) => (d ? { ...d, form: d.base } : d));
    save.reset();
  };
  const reload = () => {
    save.reset();
    void settings.refetch();
  };
  const unavailable = isNotEnabled(settings.error);

  const body = !gate.allowed ? (
    <Banner
      variant="secondary"
      icon={<LockSimple weight="fill" />}
      title={t("formsSettings.noAccessTitle")}
      description={gate.reason}
    />
  ) : unavailable ? (
    <Banner
      variant="secondary"
      icon={<Tray weight="fill" />}
      title={t("formsSettings.unavailableTitle")}
      description={t("formsSettings.unavailableDescription")}
    />
  ) : settings.error && !draft ? (
    <ErrorBanner
      error={settings.error}
      onRetry={() => void settings.refetch()}
      retrying={settings.isFetching}
    />
  ) : !draft || !settings.data ? (
    <Loading />
  ) : (
    <>
      <SaveProblem
        error={save.error}
        freshSignIn={freshSignIn}
        onConfirmed={() => {
          setFreshSignIn(false);
          // The save that was refused goes again; a refused new secret is asked for again.
          if (save.isError && save.variables) save.mutate(save.variables);
        }}
        onReload={reload}
        reloading={settings.isFetching}
      />
      {!settings.data.canStoreSecrets && (
        <Banner
          variant="secondary"
          size="sm"
          icon={<Info weight="fill" />}
          title={t("formsSettings.keyMissingTitle")}
          description={t("formsSettings.keyMissingDescription")}
        />
      )}
      <FormsEditor
        siteId={siteId}
        form={draft.form}
        base={draft.base}
        data={settings.data}
        set={set}
        show={(p) => tried && problems[p] === true}
        dirty={dirty}
        off={!gate.allowed}
        reason={gate.reason}
        onFreshSignIn={() => setFreshSignIn(true)}
        refresh={refresh}
      />
      <FormsNotice turnstile={draft.form.protection === "turnstile"} />
    </>
  );

  return (
    <SettingsSection
      id={FORM_SETTINGS_SECTION}
      title={t("formsSettings.title")}
      description={t("formsSettings.description")}
      aside={<FormsStatus unavailable={unavailable} enabled={draft?.base.enabled} />}
      footer={
        draft && !unavailable ? (
          <>
            {dirty && (
              <Button variant="ghost" onClick={discard} disabled={save.isPending}>
                {t("common.discard")}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={submit}
              loading={save.isPending}
              disabled={!gate.allowed || !dirty}
              title={gate.reason}
              data-testid="forms-settings-save"
            >
              {t("common.saveChanges")}
            </Button>
          </>
        ) : undefined
      }
    >
      {body}
    </SettingsSection>
  );
}
