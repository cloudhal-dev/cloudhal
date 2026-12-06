/**
 * Site settings › Forms › Where posts go (RFC-0057 §3, §7): the destination list, the add/edit
 * dialog, each signed destination's signing secret (created on the server, shown once) and
 * **Send a test**. The list is part of the settings draft: the section's Save sends it, as one
 * whole list, with a recent sign-in. Tests and secrets work on saved destinations only.
 */
import { dateTimeFormat } from "@cloudhal/messages/format";
import {
  Badge,
  Banner,
  Button,
  ClipboardText,
  DirectionalIcon,
  Input,
  LayerDialog,
  SectionEmpty,
  Select,
  TagInput,
  Text,
} from "@cloudhal/ui";
import { Key, PaperPlaneTilt, PencilSimple, Plus, Trash, Warning } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { listOf, useI18n } from "../i18n/index.tsx";
import {
  api,
  errorCode,
  type FormDeliveryResult,
  type FormProvider,
  type FormSecretInfo,
} from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import {
  type DestinationDraft,
  type DestinationProblem,
  destinationProblems,
  destinationTargets,
  MAX_DESTINATIONS,
  newDestination,
  PROVIDER_FIELD,
  PROVIDER_HOSTS,
  PROVIDERS,
  SIGNED,
  withProvider,
} from "../lib/form-settings.ts";
import { useToast } from "./Toast.ts";

/** The i18n key of a provider (`sheet-script` → `sheetScript`). */
export const providerKey = (p: FormProvider) =>
  (
    ({
      mailbox: "mailbox",
      webhook: "webhook",
      "sheet-script": "sheetScript",
      "form-endpoint": "formEndpoint",
      worker: "worker",
    }) as const
  )[p];

const CODE_KEY = {
  delivered: "delivered",
  refused: "refused",
  timeout: "timeout",
  failed: "failed",
  no_transport: "noTransport",
  no_secret: "noSecret",
} as const;

/** Add or edit one destination; Apply changes the draft, the section's Save sends it. */
function DestinationDialog({
  open,
  initial,
  onOpenChange,
  onApply,
}: {
  open: boolean;
  initial: DestinationDraft | undefined;
  onOpenChange: (open: boolean) => void;
  onApply: (d: DestinationDraft) => void;
}) {
  const { t } = useI18n("formsSettings");
  const [d, setD] = useState<DestinationDraft>(() => initial ?? newDestination("mailbox"));
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setD(initial ?? newDestination("mailbox"));
    setTried(false);
  }, [open, initial]);
  const problems = destinationProblems(d);
  const show = (p: DestinationProblem) => tried && problems[p] === true;
  const field = PROVIDER_FIELD[d.provider];
  const pk = providerKey(d.provider);
  const apply = () => {
    setTried(true);
    if (Object.keys(problems).length > 0) return;
    onApply(d);
  };
  return (
    <LayerDialog.Root open={open} onOpenChange={onOpenChange}>
      <LayerDialog.Content size="base" closeLabel={t("common.close")}>
        <LayerDialog.Title>
          {initial ? t("formsSettings.dialog.editTitle") : t("formsSettings.dialog.addTitle")}
        </LayerDialog.Title>
        <LayerDialog.Description>{t("formsSettings.dialog.description")}</LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-5" data-testid="destination-dialog">
            <Select
              label={t("formsSettings.fields.provider")}
              description={t(`formsSettings.providerHints.${pk}`)}
              value={d.provider}
              onValueChange={(v) => setD(withProvider(d, String(v) as FormProvider))}
              items={PROVIDERS.map((p) => ({
                value: p,
                label: t(`formsSettings.providers.${providerKey(p)}`),
              }))}
              className="w-full"
              data-testid="destination-provider"
            />
            <Input
              label={t("formsSettings.fields.label")}
              description={t("formsSettings.fields.labelHint")}
              value={d.label}
              onValueChange={(v: string) => setD({ ...d, label: v })}
              error={show("label") ? t("formsSettings.fields.labelInvalid") : undefined}
              maxLength={60}
              className="w-full"
              data-testid="destination-label"
            />
            {field === "to" && (
              <>
                <TagInput
                  label={t("formsSettings.fields.to")}
                  description={t("formsSettings.fields.toHint")}
                  value={d.to ?? []}
                  onValueChange={(to: string[]) => setD({ ...d, to })}
                  error={show("to") ? t("formsSettings.fields.toInvalid") : undefined}
                  className="w-full"
                />
                <Input
                  label={t("formsSettings.fields.replyTo")}
                  description={t("formsSettings.fields.replyToHint")}
                  value={d.replyTo ?? ""}
                  onValueChange={(v: string) => setD({ ...d, replyTo: v })}
                  error={show("replyTo") ? t("formsSettings.fields.replyToInvalid") : undefined}
                  spellCheck={false}
                  autoComplete="off"
                  className="w-full font-mono"
                />
              </>
            )}
            {field === "url" && (
              <Input
                type="url"
                label={t("formsSettings.fields.url")}
                description={
                  d.provider === "form-endpoint"
                    ? t("formsSettings.fields.urlHint.formEndpoint", {
                        hosts: listOf(PROVIDER_HOSTS["form-endpoint"] ?? [], "disjunction"),
                      })
                    : d.provider === "sheet-script"
                      ? t("formsSettings.fields.urlHint.sheetScript")
                      : t("formsSettings.fields.urlHint.webhook")
                }
                value={d.url ?? ""}
                onValueChange={(v: string) => setD({ ...d, url: v })}
                error={show("url") ? t("formsSettings.fields.urlInvalid") : undefined}
                spellCheck={false}
                autoComplete="off"
                className="w-full font-mono"
                data-testid="destination-url"
              />
            )}
            {field === "binding" && (
              <Input
                label={t("formsSettings.fields.binding")}
                description={t("formsSettings.fields.bindingHint")}
                value={d.binding ?? ""}
                onValueChange={(v: string) => setD({ ...d, binding: v })}
                error={show("binding") ? t("formsSettings.fields.bindingInvalid") : undefined}
                spellCheck={false}
                autoComplete="off"
                className="w-full font-mono"
              />
            )}
          </div>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t("common.cancel")}>
          <LayerDialog.Actions.Primary onClick={apply} data-testid="destination-apply">
            {t("formsSettings.dialog.apply")}
          </LayerDialog.Actions.Primary>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

/** A new signing secret, shown this once. */
function SecretDialog({
  shown,
  onClose,
}: {
  shown: { label: string; secret: string } | undefined;
  onClose: () => void;
}) {
  const { t } = useI18n("formsSettings");
  return (
    <LayerDialog.Root open={shown !== undefined} onOpenChange={(open) => !open && onClose()}>
      <LayerDialog.Content size="base" closeLabel={t("common.close")}>
        <LayerDialog.Title>
          {t("formsSettings.secret.dialogTitle", { label: shown?.label ?? "" })}
        </LayerDialog.Title>
        <LayerDialog.Description>
          {t("formsSettings.secret.dialogDescription")}
        </LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-5" data-testid="secret-reveal">
            <Banner
              variant="alert"
              icon={<Warning weight="fill" />}
              title={t("formsSettings.secret.onceTitle")}
              description={t("formsSettings.secret.once")}
            />
            <div className="grid gap-1.5">
              <Text size="sm" bold as="span">
                {t("formsSettings.secret.label")}
              </Text>
              <ClipboardText
                size="lg"
                text={shown?.secret ?? ""}
                tooltip={{ text: t("common.copy"), copiedText: t("common.copied") }}
              />
            </div>
          </div>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t("common.close")}>
          <LayerDialog.Actions.Primary onClick={onClose}>
            {t("formsSettings.secret.done")}
          </LayerDialog.Actions.Primary>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

/** One test result: the code as a badge, what it means, and the destination's status. */
function TestResult({ result }: { result: FormDeliveryResult }) {
  const { t } = useI18n("formsSettings");
  const key = CODE_KEY[result.code];
  return (
    <div className="grid gap-1" data-testid="test-result" data-code={result.code}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={result.code === "delivered" ? "success" : "error"} appearance="dot">
          {t(`formsSettings.codes.${key}`)}
        </Badge>
        {result.status !== undefined && (
          <Text variant="secondary" size="sm">
            {t("formsSettings.test.status", { status: result.status })}
          </Text>
        )}
      </div>
      <Text variant="secondary" size="sm">
        {t(`formsSettings.codeHints.${key}`)}
      </Text>
    </div>
  );
}

/** One destination: its name, kind, target and Forms; test, edit, remove; its signing secret. */
function DestinationRow({
  d,
  isSaved,
  secret,
  result,
  canStoreSecrets,
  dirty,
  disabled,
  title,
  testing,
  rotating,
  onTest,
  onEdit,
  onRemove,
  onRotate,
}: {
  d: DestinationDraft;
  isSaved: boolean;
  secret: FormSecretInfo | null | undefined;
  result: FormDeliveryResult | undefined;
  canStoreSecrets: boolean;
  dirty: boolean;
  disabled: boolean;
  title: string | undefined;
  testing: boolean;
  rotating: boolean;
  onTest: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onRotate: () => void;
}) {
  const { t, locale } = useI18n("formsSettings");
  return (
    <div
      className="grid gap-3 border-kumo-hairline border-t py-4 first:border-t-0 first:pt-0"
      data-testid="destination"
      data-provider={d.provider}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-[1_1_14rem] gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Text bold as="span">
              {d.label}
            </Text>
            <Badge variant="neutral">
              {t(`formsSettings.providers.${providerKey(d.provider)}`)}
            </Badge>
            {!isSaved && (
              <Badge variant="neutral" appearance="dot">
                {t("formsSettings.destinations.unsaved")}
              </Badge>
            )}
          </div>
          <Text variant="secondary" size="sm">
            <span className="break-all font-mono">{listOf(destinationTargets(d))}</span>
          </Text>
          <Text variant="secondary" size="sm">
            {d.forms === "all"
              ? t("formsSettings.destinations.allForms")
              : t("formsSettings.destinations.someForms", { count: d.forms.length })}
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            icon={<DirectionalIcon icon={PaperPlaneTilt} />}
            disabled={!isSaved || dirty}
            title={dirty ? t("formsSettings.test.saveFirst") : undefined}
            loading={testing}
            onClick={onTest}
          >
            {t("formsSettings.destinations.test")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            shape="square"
            icon={<PencilSimple />}
            aria-label={t("formsSettings.destinations.editLabel", { label: d.label })}
            disabled={disabled}
            onClick={onEdit}
          />
          <Button
            variant="ghost"
            size="sm"
            shape="square"
            icon={<Trash />}
            aria-label={t("formsSettings.destinations.removeLabel", { label: d.label })}
            disabled={disabled}
            onClick={onRemove}
          />
        </div>
      </div>
      {SIGNED.has(d.provider) && (
        <div className="flex flex-wrap items-center gap-2" data-testid="signing-secret">
          <Text size="sm" bold as="span">
            {t("formsSettings.secret.label")}
          </Text>
          {secret ? (
            <Badge variant="success" appearance="dot">
              {t("formsSettings.secret.savedOn", {
                date: dateTimeFormat(locale, { dateStyle: "medium" }).format(
                  new Date(secret.updatedAt),
                ),
              })}
            </Badge>
          ) : (
            <Text variant="secondary" size="sm">
              {!canStoreSecrets
                ? t("formsSettings.secret.keyMissing")
                : isSaved
                  ? t("formsSettings.secret.none")
                  : t("formsSettings.secret.saveFirst")}
            </Text>
          )}
          {isSaved && canStoreSecrets && (
            <Button
              variant="ghost"
              size="sm"
              icon={<Key />}
              disabled={disabled}
              title={title}
              loading={rotating}
              onClick={onRotate}
            >
              {secret ? t("formsSettings.secret.replace") : t("formsSettings.secret.create")}
            </Button>
          )}
        </div>
      )}
      {result && <TestResult result={result} />}
    </div>
  );
}

export interface FormDestinationsProps {
  siteId: string;
  list: DestinationDraft[];
  /** The saved destinations' ids: tests and secrets work on these only. */
  saved: ReadonlySet<string>;
  /** Unsaved edits anywhere in the settings: a test goes to the saved copy. */
  dirty: boolean;
  secrets: Record<string, FormSecretInfo | null>;
  canStoreSecrets: boolean;
  disabled: boolean;
  title: string | undefined;
  onChange: (list: DestinationDraft[]) => void;
  /** The server asked for a recent sign-in (`fresh_sign_in_required`). */
  onFreshSignIn: () => void;
  /** A secret was created: the settings (its date) are read again. */
  onSecret: () => void;
}

export function FormDestinations(props: FormDestinationsProps) {
  const { siteId, list, saved, dirty, secrets, canStoreSecrets, disabled, title } = props;
  const { t } = useI18n("formsSettings");
  const toast = useToast();
  const [editing, setEditing] = useState<{ open: boolean; d?: DestinationDraft }>({
    open: false,
  });
  const [shown, setShown] = useState<{ label: string; secret: string }>();
  const [results, setResults] = useState<Record<string, FormDeliveryResult>>({});

  const test = useMutation({
    mutationFn: (destinationId?: string) => api.forms.test(siteId, destinationId),
    onSuccess: ({ results: got }) =>
      setResults((r) => ({ ...r, ...Object.fromEntries(got.map((x) => [x.destinationId, x])) })),
    onError: (e) => toast.error(t("formsSettings.test.failed"), apiErrorText(t, e)),
  });
  const rotate = useMutation({
    mutationFn: (d: DestinationDraft) => api.forms.rotateSecret(siteId, d.id ?? ""),
    onSuccess: ({ secret }, d) => {
      setShown({ label: d.label, secret });
      props.onSecret();
    },
    onError: (e) => {
      if (errorCode(e) === "fresh_sign_in_required") props.onFreshSignIn();
      else toast.error(t("formsSettings.secret.failed"), apiErrorText(t, e));
    },
  });

  const apply = (d: DestinationDraft) => {
    const at = list.findIndex((x) => x.key === d.key);
    props.onChange(at === -1 ? [...list, d] : list.map((x) => (x.key === d.key ? d : x)));
    setEditing({ open: false });
  };
  const savedCount = list.filter((d) => d.id && saved.has(d.id)).length;
  const full = list.length >= MAX_DESTINATIONS;

  return (
    <div className="grid gap-3" data-testid="form-destinations">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-[1_1_16rem] gap-1.5">
          <Text bold as="h3">
            {t("formsSettings.destinations.title")}
          </Text>
          <Text variant="secondary" size="sm">
            {full ? t("formsSettings.destinations.limit") : t("formsSettings.destinations.hint")}
          </Text>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<Plus />}
          disabled={disabled || full}
          title={title}
          onClick={() => setEditing({ open: true })}
          data-testid="destination-add"
        >
          {t("formsSettings.destinations.add")}
        </Button>
      </div>
      {list.length === 0 ? (
        <SectionEmpty
          title={t("formsSettings.destinations.emptyTitle")}
          description={t("formsSettings.destinations.emptyDescription")}
        />
      ) : (
        <div className="grid">
          {list.map((d) => (
            <DestinationRow
              key={d.key}
              d={d}
              isSaved={d.id !== undefined && saved.has(d.id)}
              secret={d.id ? secrets[d.id] : undefined}
              result={d.id ? results[d.id] : undefined}
              canStoreSecrets={canStoreSecrets}
              dirty={dirty}
              disabled={disabled}
              title={title}
              testing={test.isPending && test.variables === d.id}
              rotating={rotate.isPending && rotate.variables?.key === d.key}
              onTest={() => test.mutate(d.id)}
              onEdit={() => setEditing({ open: true, d })}
              onRemove={() => props.onChange(list.filter((x) => x.key !== d.key))}
              onRotate={() => rotate.mutate(d)}
            />
          ))}
        </div>
      )}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-kumo-hairline border-t pt-4"
        data-testid="form-test"
      >
        <Text variant="secondary" size="sm">
          {savedCount === 0
            ? t("formsSettings.test.none")
            : dirty
              ? t("formsSettings.test.saveFirst")
              : t("formsSettings.test.hint")}
        </Text>
        <Button
          variant="secondary"
          size="sm"
          icon={<DirectionalIcon icon={PaperPlaneTilt} />}
          disabled={savedCount === 0 || dirty}
          loading={test.isPending && test.variables === undefined}
          onClick={() => test.mutate(undefined)}
          data-testid="form-test-all"
        >
          {t("formsSettings.test.button")}
        </Button>
      </div>
      <DestinationDialog
        open={editing.open}
        initial={editing.d}
        onOpenChange={(open) => setEditing((e) => ({ ...e, open }))}
        onApply={apply}
      />
      <SecretDialog shown={shown} onClose={() => setShown(undefined)} />
    </div>
  );
}
