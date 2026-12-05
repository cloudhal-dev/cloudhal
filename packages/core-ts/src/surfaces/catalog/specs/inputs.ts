/**
 * Input primitives (RFC-0020 §2, RFC-0022 §2): Toggle, Select, Slider and the local inputs
 * NumberField, TextField, Checkbox, RadioGroup. They write only to the surface's data, in the
 * reader's browser.
 */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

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
    help: { tag: "span", legacyClass: "ch-field__help" },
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
    help: { tag: "span", legacyClass: "ch-field__help" },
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
    help: { tag: "span", legacyClass: "ch-field__help" },
  },
});
