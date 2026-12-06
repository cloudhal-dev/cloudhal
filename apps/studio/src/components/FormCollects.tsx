/**
 * What a reader Form collects, wherever a publish carrying one asks a person to approve it
 * (RFC-0053 §6 as amended by RFC-0057, P7f-3): "The contact form collects email address, phone
 * number and 2 text fields." Shown in the site Publish dialog (`PublishForms`, loaded with it) and
 * on the Approvals page's pending publish requests. Field kinds and counts only: never an answer.
 */
import { Banner, Text } from "@cloudhal/ui";
import { Envelope } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { listOf, type TFunction, useT } from "../i18n/index.tsx";
import { api, type FormCollect, type FormCollectField } from "../lib/api.ts";

/** The kinds a person reads, in the order the sentence lists them. */
const KINDS = [
  "email",
  "phone",
  "link",
  "text",
  "longText",
  "number",
  "date",
  "choice",
  "choices",
  "yesNo",
  "field",
] as const;
type FieldKind = (typeof KINDS)[number];

const TEXT_KINDS: Record<string, FieldKind> = { email: "email", tel: "phone", url: "link" };
const BY_COMPONENT: Record<string, FieldKind> = {
  TextArea: "longText",
  NumberField: "number",
  DateField: "date",
  Select: "choice",
  RadioGroup: "choice",
  CheckboxGroup: "choices",
  Checkbox: "yesNo",
  Switch: "yesNo",
};

/** A field's kind as the sentence names it. */
export function fieldKind(field: FormCollectField): FieldKind {
  if (field.component === "TextField") return TEXT_KINDS[field.kind ?? ""] ?? "text";
  return BY_COMPONENT[field.component] ?? "field";
}

/** "email address, phone number and 2 text fields": each kind once, with its count. */
export function collectedFields(t: TFunction<"forms">, fields: readonly FormCollectField[]) {
  const counts = new Map<FieldKind, number>();
  for (const f of fields) counts.set(fieldKind(f), (counts.get(fieldKind(f)) ?? 0) + 1);
  return listOf(
    KINDS.filter((k) => counts.has(k)).map((kind) =>
      t("forms.kind", { kind, count: counts.get(kind) ?? 0 }),
    ),
  );
}

const PURPOSES = new Set(["contact", "feedback", "quote", "rsvp"] as const);
type Purpose = typeof PURPOSES extends Set<infer P> ? P : never;
const isPurpose = (p: string): p is Purpose => PURPOSES.has(p as Purpose);

/** One Form's sentence: its purpose, then what it collects. */
function collectsText(t: TFunction<"forms">, form: FormCollect): string {
  const fields = collectedFields(t, form.fields);
  return isPurpose(form.purpose)
    ? t("forms.collects", { purpose: form.purpose, fields })
    : t("forms.collectsAny", { fields });
}

/** The notice: how many Forms the publish adds or changes, then one sentence per Form. */
export function FormCollects({ forms }: { forms: readonly FormCollect[] }) {
  const t = useT("forms");
  if (forms.length === 0) return null;
  return (
    <div data-testid="form-collects">
      <Banner
        variant="alert"
        size="sm"
        icon={<Envelope weight="fill" />}
        title={t("forms.title", { count: forms.length })}
        description={
          <span className="grid gap-1">
            <span>{t("forms.description")}</span>
            {forms.map((f) => (
              <Text key={`${f.nodeId}:${f.ref}`} as="span" size="sm" data-form-ref={f.ref}>
                {collectsText(t, f)}
              </Text>
            ))}
          </span>
        }
      />
    </div>
  );
}

/** A publish dialog's part: the Forms publishing `snapshotId` (else now) would add or change. */
export function PublishForms({
  siteId,
  open,
  snapshotId,
}: {
  siteId: string;
  open: boolean;
  snapshotId?: string | undefined;
}) {
  const forms = useQuery({
    queryKey: ["pending-forms", siteId, snapshotId ?? null],
    queryFn: () => api.forms.pending(siteId, snapshotId),
    enabled: open,
    staleTime: 0,
    retry: false,
  });
  return open && forms.data ? <FormCollects forms={forms.data.forms} /> : null;
}
