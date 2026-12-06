/**
 * RFC-0053 §1: the props every field primitive gains for reader forms. `name` (a closed pattern
 * Cloudhal writes, not an agent regex; `website` is reserved for stage B's honeypot) and `required`
 * on all of them; `autocomplete`, a closed token list, on the fields where HTML takes the
 * attribute (text, multi-line text, number, date and select: never a checkbox or a radio). No
 * token asks for a password, a card, a one-time code or a username.
 *
 * In local mode `name` is data for stage B's Form (the page draws no `name` attribute, so two
 * surfaces' radio groups never merge), `required` is the native attribute (the browser's own
 * validity and "required" read by screen readers), and `autocomplete` is drawn as the attribute.
 */

/** RFC-0053 §1's closed autocomplete tokens. */
export const AUTOCOMPLETE_TOKENS = [
  "off",
  "name",
  "given-name",
  "family-name",
  "email",
  "tel",
  "organization",
  "organization-title",
  "street-address",
  "address-line1",
  "address-line2",
  "address-level1",
  "address-level2",
  "postal-code",
  "country-name",
  "url",
  "bday",
  "language",
] as const;

/** Reserved for stage B's honeypot field. */
export const RESERVED_FIELD_NAMES: readonly string[] = ["website"];

const name = {
  type: "string" as const,
  pattern: "^[a-z][a-z0-9_]{0,31}$",
  description: {
    en: "The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form.",
    tr: "Bir Form gönderdiğinde alanın anahtarı (küçük harf, rakam ve _; website olamaz); formda benzersiz.",
  },
};

const required = {
  type: "boolean" as const,
  description: {
    en: "True when the reader must fill it; the browser marks it and screen readers say required.",
    tr: "Okurun doldurması gerektiğinde true; tarayıcı işaretler, ekran okuyucular zorunlu der.",
  },
};

const autocomplete = {
  type: "string" as const,
  enum: [...AUTOCOMPLETE_TOKENS],
  description: {
    en: "What the browser may fill in from what it knows (e.g. email, given-name, postal-code, bday); off for none.",
    tr: "Tarayıcının bildiklerinden doldurabileceği (ör. email, given-name, postal-code, bday); hiçbiri için off.",
  },
};

/** `name` and `required`: every field primitive. */
export const FIELD_FORM_PROPS = { name, required };
/** `name`, `required` and `autocomplete`: the fields whose control takes `autocomplete`. */
export const FILL_FORM_PROPS = { name, required, autocomplete };
