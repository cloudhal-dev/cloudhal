/**
 * RFC-0053 §1 stage A (catalog 1.2): the field primitives reader forms add, in local mode first.
 * TextArea and DateField are inputs (`traits.input`) that write to the surface's data in the
 * reader's browser, like TextField; each sets RFC-0052's `traits.formControl`, which stage B's
 * form checks read. Fieldset groups fields under a legend. Nothing here is sent anywhere until
 * stage B's Form exists. `name`, `required` and `autocomplete` follow on every field (P6c).
 */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";
import { error, help, invalid } from "./inputs.ts";

/** A `YYYY-MM-DD` day prop (the `date` format, `prop-formats.ts`). */
const day = (en: string, tr: string) => ({
  type: "string" as const,
  format: "date" as const,
  maxLength: 10,
  description: { en, tr },
});

export const TEXT_AREA = definePrimitive({
  name: "TextArea",
  title: { en: "Text area", tr: "Metin kutusu" },
  description: {
    en: "Several lines of text the reader types; bind value: {path}. Nothing is sent anywhere.",
    tr: "Okurun yazdığı birkaç satır metin; value'yu {path} ile bağlayın. Hiçbir yere gönderilmez.",
  },
  category: "interactive",
  props: schema(
    {
      label: {
        ...label(80),
        description: {
          en: "The field's name, shown above it and read by screen readers (e.g. Your notes).",
          tr: "Alanın adı; üstünde görünür, ekran okuyucular okur (ör. Notlarınız).",
        },
      },
      value: {
        type: "string",
        maxLength: 5000,
        description: {
          en: "Bind it ({path}): what the reader types is written there, line breaks kept; start the data at an empty string.",
          tr: "{path} ile bağlayın: okurun yazdığı satır sonlarıyla oraya yazılır; veriyi boş metinle başlatın.",
        },
      },
      placeholder: {
        type: "string",
        maxLength: 120,
        description: {
          en: "A hint shown while the field is empty; never instead of the label.",
          tr: "Alan boşken görünen ipucu; asla etiketin yerine geçmez.",
        },
      },
      rows: {
        type: "integer",
        minimum: 2,
        maximum: 12,
        description: {
          en: "How many lines tall it starts (4 when left out); the reader can make it taller.",
          tr: "Kaç satır yüksekliğinde başladığı (verilmezse 4); okur büyütebilir.",
        },
      },
      maxLength: {
        type: "integer",
        minimum: 1,
        maximum: 5000,
        description: {
          en: "The most characters the reader can type (5000 when left out).",
          tr: "Okurun yazabileceği en çok karakter (verilmezse 5000).",
        },
      },
      help,
      invalid,
      error,
    },
    ["label", "value"],
  ),
  children: "none",
  example: { props: { label: "Your notes", value: { path: "/notes" }, rows: 4 } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "compute",
    needs: [
      "let the reader type a few lines the surface uses",
      "preview a longer text, such as a bio or a note",
    ],
    not: "one line → TextField; a number → NumberField",
    suggestFor: ["MultilineInput", "TextBox"],
    cues: ["message", "notes", "bio", "description", "comments"],
  },
  docs: {
    summary:
      "A native multi-line text box; what the reader types (line breaks kept) is written to the path value is bound to, and nothing is sent anywhere.",
    tier: "extended",
    topics: ["inputs", "forms"],
    dont: [
      "Don't use TextArea to collect messages: nothing is sent anywhere until a Form exists",
      "Don't use TextArea for one line, such as a name → TextField",
    ],
    a11y: "A native textarea inside a label element, so the label names it; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.",
    noJs: "The box can be typed in, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "text-area",
  traits: { input: { model: "value" }, formControl: true },
  parts: {
    root: { tag: "label" },
    label: { tag: "span" },
    input: { tag: "textarea" },
    help: { tag: "span" },
    error: { tag: "span" },
  },
});

export const DATE_FIELD = definePrimitive({
  name: "DateField",
  title: { en: "Date field", tr: "Tarih alanı" },
  description: {
    en: "A day the reader picks, as YYYY-MM-DD; bind value: {path}. daysBetween and age compute with it.",
    tr: "Okurun seçtiği gün, YYYY-AA-GG olarak; value'yu {path} ile bağlayın. daysBetween ve age onunla hesaplar.",
  },
  category: "interactive",
  props: schema(
    {
      label: {
        ...label(80),
        description: {
          en: "The field's name, shown above it and read by screen readers (e.g. Date of birth).",
          tr: "Alanın adı; üstünde görünür, ekran okuyucular okur (ör. Doğum tarihi).",
        },
      },
      value: {
        type: "string",
        maxLength: 10,
        description: {
          en: 'Bind it ({path}): the chosen day is written there as YYYY-MM-DD ("" until one is chosen); start the data at an empty string or a day.',
          tr: '{path} ile bağlayın: seçilen gün oraya YYYY-AA-GG olarak yazılır (seçilene dek ""); veriyi boş metinle veya bir günle başlatın.',
        },
      },
      min: day(
        "The earliest day the reader may pick, as YYYY-MM-DD.",
        "Okurun seçebileceği en erken gün, YYYY-AA-GG olarak.",
      ),
      max: day(
        "The latest day the reader may pick, as YYYY-MM-DD.",
        "Okurun seçebileceği en geç gün, YYYY-AA-GG olarak.",
      ),
      help,
      invalid,
      error,
    },
    ["label", "value"],
  ),
  children: "none",
  example: { props: { label: "Date of birth", value: { path: "/born" }, max: "2026-12-31" } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "compute",
    needs: [
      "let the reader pick a day the surface computes with",
      "count days or an age from a chosen date",
    ],
    not: "a time or a month alone: not yet; a year alone → NumberField",
    aliases: ["DateInput", "DatePicker"],
    suggestFor: ["Calendar", "DateTimePicker"],
    cues: ["date", "birthday", "age", "deadline", "days until"],
  },
  docs: {
    summary:
      "A native date input (the browser's own picker); the chosen day is written as YYYY-MM-DD to the path value is bound to, for daysBetween and age.",
    tier: "extended",
    topics: ["inputs", "forms", "calculators"],
    dont: [
      "Don't ask for a date with a TextField: DateField gives every reader the native picker",
      "Don't write today's date into the data: daysBetween and age use the reader's today when to is left out",
    ],
    a11y: "A native date input inside a label element, so the label names it and the browser's picker is keyboard-operable; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.",
    noJs: "The day can be picked, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "date-field",
  traits: { input: { model: "value" }, formControl: true },
  parts: {
    root: { tag: "label" },
    label: { tag: "span" },
    input: { tag: "input" },
    help: { tag: "span" },
    error: { tag: "span" },
  },
});

export const FIELDSET = definePrimitive({
  name: "Fieldset",
  title: { en: "Field group", tr: "Alan grubu" },
  description: {
    en: "Groups related fields under a legend, such as an address; its children are the fields.",
    tr: "İlgili alanları bir başlık altında toplar (ör. adres); çocukları alanlardır.",
  },
  category: "layout",
  props: schema(
    {
      label: {
        ...label(80),
        description: {
          en: "The group's name, shown as its legend and read before each field in it (e.g. Delivery address).",
          tr: "Grubun adı; başlığı olarak görünür ve içindeki her alandan önce okunur (ör. Teslimat adresi).",
        },
      },
      help: {
        ...help,
        description: {
          en: "A line under the legend saying what the group is for; screen readers read it with the group.",
          tr: "Başlığın altında grubun ne için olduğunu söyleyen satır; ekran okuyucular grupla birlikte okur.",
        },
      },
    },
    ["label"],
  ),
  children: "any",
  example: { props: { label: "Trip" } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "lay-out",
    needs: ["group related fields under one name, such as an address"],
    not: "one set of choices → RadioGroup (already a group); a visual box → Card",
    aliases: ["FieldGroup"],
    suggestFor: ["FormSection", "FormGroup"],
    cues: ["address", "group", "section of a form", "details"],
  },
  docs: {
    summary:
      "A native fieldset whose legend is the label; the fields inside are announced with the group's name.",
    tier: "extended",
    topics: ["forms"],
    dont: [
      "Don't wrap a single field in a Fieldset: the field's label is enough",
      "Don't nest Fieldsets more than one deep",
    ],
    a11y: "A native fieldset named by its legend, which screen readers read when focus enters a field inside; help is tied to it with aria-describedby.",
    noJs: "Fully static.",
  },
  slot: "fieldset",
  parts: {
    root: { tag: "fieldset" },
    label: { tag: "legend" },
    help: { tag: "span" },
    content: { tag: "div" },
  },
});
