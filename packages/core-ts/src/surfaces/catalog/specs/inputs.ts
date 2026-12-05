/**
 * Input primitives (RFC-0020 §2, RFC-0022 §2): Toggle, Select, Slider and the local inputs
 * NumberField, TextField, Checkbox, RadioGroup. They write only to the surface's data, in the
 * reader's browser.
 */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/**
 * RFC-0052 §6's field helper: what a field shows under its control, each named by the control's
 * `aria-describedby` (help first, then error) — the help text, and (catalog 1.1) the error shown
 * while the field is invalid. Slots `<field>-help` and `<field>-error`, beside the field's root
 * (`<field>`) and `<field>-label`; the error is a new part, so it has no `ch-` class.
 */
const FIELD_HELP = {
  help: { tag: "span", legacyClass: "ch-field__help" },
} as const;
const FIELD_PARTS = { ...FIELD_HELP, error: { tag: "span" } } as const;

/** Catalog 1.1: the words of the field helper's error part. */
const error = {
  type: "string" as const,
  minLength: 1,
  maxLength: 200,
  description: {
    en: "What to fix, shown under the field while it is invalid (bind invalid to a check); screen readers read it with the field.",
    tr: "Neyin düzeltileceği; alan geçersizken altında görünür (invalid'i bir denetime bağlayın), ekran okuyucular alanla birlikte okur.",
  },
};

export const TOGGLE = definePrimitive({
  name: "Toggle",
  title: { en: "Toggle", tr: "Seçici" },
  description: {
    en: "A row of choices; the chosen one is written to `value`'s path (bind it: {path}). The label shows above it.",
    tr: "Seçenekler; seçilen, value'nun yoluna yazılır. Etiket üstünde görünür.",
  },
  category: "interactive",
  props: schema(
    {
      label: label(80),
      options: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 60 },
        minItems: 2,
        maxItems: 8,
      },
      value: { type: "string", maxLength: 60 },
    },
    ["options", "value"],
  ),
  children: "none",
  example: { props: { label: "Billing", options: ["monthly", "yearly"], value: "monthly" } },
  since: "1.0",
  stability: "stable",
  slot: "toggle",
  traits: { input: {} },
  parts: {
    // With a label; without one the root is the `group` part on its own.
    root: { tag: "fieldset", legacyClass: "ch-radio ch-toggle-field" },
    label: { tag: "legend", legacyClass: "ch-field__label" },
    group: { tag: "div", legacyClass: "ch-toggle" },
    option: { tag: "label", legacyClass: "ch-toggle__option" },
    input: { tag: "input", native: ["checked"] },
  },
});

export const SELECT = definePrimitive({
  name: "Select",
  title: { en: "Select", tr: "Açılır liste" },
  category: "interactive",
  props: schema(
    {
      label: label(80),
      options: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 80 },
        minItems: 1,
        maxItems: 50,
      },
      value: { type: "string", maxLength: 80 },
      // Catalog 1.1 (RFC-0052 §6).
      placeholder: {
        type: "string",
        minLength: 1,
        maxLength: 60,
        description: {
          en: "A first, unselectable line (e.g. Choose a size), shown while value is none of the options.",
          tr: "Seçilemeyen ilk satır (ör. Bir boyut seçin); value seçeneklerden biri değilken görünür.",
        },
      },
    },
    ["label", "options", "value"],
  ),
  children: "none",
  example: { props: { label: "Team size", options: ["1–5", "6–20", "21+"], value: "1–5" } },
  since: "1.0",
  stability: "stable",
  slot: "select",
  traits: { input: {} },
  parts: {
    root: { tag: "label", legacyClass: "ch-field" },
    label: { tag: "span", legacyClass: "ch-field__label" },
    select: { tag: "select", legacyClass: "ch-select" },
    // Catalog 1.1: the placeholder's `<option value="" disabled>`.
    placeholder: { tag: "option" },
  },
});

export const SLIDER = definePrimitive({
  name: "Slider",
  title: { en: "Slider", tr: "Kaydırıcı" },
  category: "interactive",
  props: schema(
    {
      label: label(80),
      min: { type: "number" },
      max: { type: "number" },
      step: { type: "number", minimum: 0 },
      value: { type: "number" },
      // Catalog 1.1 (RFC-0052 §6).
      valueText: {
        type: "string",
        minLength: 1,
        maxLength: 80,
        description: {
          en: "The value in words, read by screen readers and shown beside the slider instead of the bare number (e.g. 5 seats). Bind it to a pluralize or formatNumber of value's path so it follows the slider.",
          tr: "Değerin sözcüklerle hali; ekran okuyucular okur ve kaydırıcının yanında sayı yerine görünür (ör. 5 koltuk). value'yu izlemesi için bağlayın.",
        },
      },
    },
    ["label", "min", "max", "value"],
  ),
  children: "none",
  example: { props: { label: "Seats", min: 1, max: 50, step: 1, value: 5 } },
  since: "1.0",
  stability: "stable",
  slot: "slider",
  traits: { input: {} },
  parts: {
    root: { tag: "label", legacyClass: "ch-field" },
    label: { tag: "span", legacyClass: "ch-field__label" },
    control: { tag: "span", legacyClass: "ch-slider" },
    value: { tag: "output", legacyClass: "ch-slider__value" },
  },
});

// RFC-0022 §2: local inputs. They write only to the surface's data, in the reader's browser.
export const NUMBER_FIELD = definePrimitive({
  name: "NumberField",
  title: { en: "Number field", tr: "Sayı alanı" },
  description: {
    en: "A number the reader types; bind value: {path}. Nothing is sent anywhere.",
    tr: "Okurun yazdığı sayı; value'yu {path} ile bağlayın. Hiçbir yere gönderilmez.",
  },
  category: "interactive",
  props: schema(
    {
      label: label(80),
      value: { type: "number" },
      min: { type: "number" },
      max: { type: "number" },
      step: { type: "number", minimum: 0 },
      unit: { type: "string", maxLength: 20 },
      placeholder: { type: "string", maxLength: 60 },
      help: { type: "string", maxLength: 200 },
      invalid: { type: "boolean" },
      error,
    },
    ["label", "value"],
  ),
  children: "none",
  example: {
    props: { label: "Weight", value: { path: "/weight" }, min: 30, max: 250, unit: "kg" },
  },
  since: "1.0",
  stability: "stable",
  slot: "number-field",
  traits: { input: { model: "value" } },
  parts: {
    root: { tag: "label", legacyClass: "ch-field" },
    label: { tag: "span", legacyClass: "ch-field__label" },
    wrap: { tag: "span", legacyClass: "ch-input-wrap" },
    input: { tag: "input", legacyClass: "ch-input" },
    unit: { tag: "span", legacyClass: "ch-input__unit" },
    ...FIELD_PARTS,
  },
});

export const TEXT_FIELD = definePrimitive({
  name: "TextField",
  title: { en: "Text field", tr: "Metin alanı" },
  description: {
    en: "One line of text the reader types; bind value: {path}. Nothing is sent anywhere.",
    tr: "Okurun yazdığı tek satır; value'yu {path} ile bağlayın. Hiçbir yere gönderilmez.",
  },
  category: "interactive",
  props: schema(
    {
      label: label(80),
      value: { type: "string", maxLength: 500 },
      placeholder: { type: "string", maxLength: 60 },
      maxLength: { type: "integer", minimum: 1, maximum: 500 },
      kind: { type: "string", enum: ["text", "email"] },
      help: { type: "string", maxLength: 200 },
      invalid: { type: "boolean" },
      error,
    },
    ["label", "value"],
  ),
  children: "none",
  example: { props: { label: "Your name", value: { path: "/name" }, placeholder: "Ada" } },
  since: "1.0",
  stability: "stable",
  slot: "text-field",
  traits: { input: { model: "value" } },
  parts: {
    root: { tag: "label", legacyClass: "ch-field" },
    label: { tag: "span", legacyClass: "ch-field__label" },
    input: { tag: "input", legacyClass: "ch-input" },
    ...FIELD_PARTS,
  },
});

export const CHECKBOX = definePrimitive({
  name: "Checkbox",
  title: { en: "Checkbox", tr: "Onay kutusu" },
  description: {
    en: "A yes/no the reader ticks; bind checked: {path}.",
    tr: "Okurun işaretlediği evet/hayır; checked'i {path} ile bağlayın.",
  },
  category: "interactive",
  props: schema({ label: label(120), checked: { type: "boolean" } }, ["label", "checked"]),
  children: "none",
  example: { props: { label: "Include VAT", checked: { path: "/vat" } } },
  since: "1.0",
  stability: "stable",
  slot: "checkbox",
  traits: { input: { model: "checked" } },
  parts: {
    root: { tag: "label", legacyClass: "ch-check" },
    input: { tag: "input", native: ["checked"] },
  },
});

export const RADIO_GROUP = definePrimitive({
  name: "RadioGroup",
  title: { en: "Radio group", tr: "Seçenek grubu" },
  description: {
    en: "One choice from a few labelled options; bind value: {path}. variant buttons is a segmented control.",
    tr: "Birkaç etiketli seçenekten biri; value'yu {path} ile bağlayın. variant buttons bölümlü düğmelerdir.",
  },
  category: "interactive",
  props: schema(
    {
      label: label(80),
      value: { type: "string", maxLength: 60 },
      options: {
        type: "array",
        minItems: 2,
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["value", "label"],
          properties: {
            value: { type: "string", minLength: 1, maxLength: 60 },
            label: { type: "string", minLength: 1, maxLength: 60 },
          },
        },
      },
      variant: { type: "string", enum: ["list", "buttons"] },
      help: { type: "string", maxLength: 200 },
    },
    ["label", "value", "options"],
  ),
  children: "none",
  example: {
    props: {
      label: "Activity",
      value: { path: "/activity" },
      variant: "buttons",
      options: [
        { value: "low", label: "Low" },
        { value: "high", label: "High" },
      ],
    },
  },
  since: "1.0",
  stability: "stable",
  slot: "radio-group",
  traits: { input: { model: "value" } },
  parts: {
    root: { tag: "fieldset", legacyClass: "ch-radio" },
    label: { tag: "legend", legacyClass: "ch-field__label" },
    options: { tag: "span", legacyClass: "ch-radio__options" },
    option: { tag: "label", legacyClass: "ch-radio__option" },
    input: { tag: "input", native: ["checked"] },
    ...FIELD_HELP,
  },
});
