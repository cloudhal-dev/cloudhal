/**
 * RFC-0053 §7 (kept by RFC-0057 §8), stage C's notices: `Site.forms.notices[purpose]` says why the
 * site asks and what it does with the answers. A Form that asks for something personal (an email
 * or phone field, or a personal autocomplete token) goes live only with its purpose's notice: the
 * publish gate refuses it otherwise (`forms_notice_missing`, a person's fix). The platform draws
 * the notice above the send button, and the delivered document names its version. The store
 * raises a notice's `version` whenever its text changes, so a version always names one text.
 * Pure and Worker-safe.
 */
import type { FormNotice, FormsSettings, Site } from "@cloudhal/core-contracts";
import { canonicalJson } from "./hash.ts";

/** Autocomplete tokens that name or reach a person (RFC-0053 §1's closed list, the personal part). */
export const PERSONAL_AUTOCOMPLETE: ReadonlySet<string> = new Set([
  "name",
  "given-name",
  "family-name",
  "email",
  "tel",
  "street-address",
  "address-line1",
  "address-line2",
  "address-level2",
  "postal-code",
  "bday",
]);

/** A field as `surfaceForms` reads it. */
export interface NoticeField {
  readonly component: string;
  readonly kind?: string | undefined;
  readonly autocomplete?: string | undefined;
}

/** Whether a field asks for something personal: an email or phone field, or a personal token. */
export function isPersonalField(field: NoticeField): boolean {
  if (field.component === "TextField" && (field.kind === "email" || field.kind === "tel"))
    return true;
  return field.autocomplete !== undefined && PERSONAL_AUTOCOMPLETE.has(field.autocomplete);
}

/** The notice of `purpose`, when the site has one. */
export function noticeOf(
  site: Pick<Site, "forms"> | undefined,
  purpose: string,
): FormNotice | undefined {
  const notices = site?.forms?.notices as Record<string, FormNotice | undefined> | undefined;
  return notices?.[purpose];
}

/** The notice's text in `locale`, else the site's default language, else its first language. */
export function noticeText(
  notice: FormNotice,
  locale: string | undefined,
  defaultLocale?: string,
): string | undefined {
  const text = notice.text as Record<string, string>;
  return (
    (locale ? text[locale] : undefined) ??
    (defaultLocale ? text[defaultLocale] : undefined) ??
    Object.values(text)[0]
  );
}

/** The Forms among `forms` that ask for something personal but whose purpose has no notice. */
export function formsMissingNotice<
  F extends { readonly purpose: string; readonly fields: readonly NoticeField[] },
>(site: Pick<Site, "forms"> | undefined, forms: readonly F[]): F[] {
  return forms.filter(
    (f) => f.fields.some(isPersonalField) && noticeOf(site, f.purpose) === undefined,
  );
}

/**
 * The notices as the store writes them: a notice whose text changed gets the stored version plus
 * one, an unchanged one keeps the stored version, a new one starts at 1. The version a writer
 * sends is ignored, so it always names one text.
 */
export function stampNotices(
  next: FormsSettings,
  stored: FormsSettings | undefined,
): FormsSettings {
  if (!next.notices) return next;
  const was = (stored?.notices ?? {}) as Record<string, FormNotice | undefined>;
  const notices: Record<string, FormNotice> = {};
  for (const [purpose, notice] of Object.entries(next.notices) as [string, FormNotice][]) {
    const before = was[purpose];
    const version = !before
      ? 1
      : canonicalJson(before.text) === canonicalJson(notice.text)
        ? before.version
        : before.version + 1;
    notices[purpose] = { ...notice, version };
  }
  return { ...next, notices: notices as NonNullable<FormsSettings["notices"]> };
}
