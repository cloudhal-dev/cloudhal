/**
 * Input primitives (RFC-0020 §2, RFC-0022 §2): Toggle, Select, Slider and the local inputs
 * NumberField, TextField, Checkbox, RadioGroup and (catalog 1.2) Switch. They write only to the surface's data, in the
 * reader's browser.
 */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";
import { FIELD_FORM_PROPS, FILL_FORM_PROPS } from "./field-props.ts";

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
export const error = {
  type: "string" as const,
  minLength: 1,
  maxLength: 200,
  description: {
    en: "What to fix, shown under the field while it is invalid (bind invalid to a check); screen readers read it with the field.",
    tr: "Neyin düzeltileceği; alan geçersizken altında görünür (invalid'i bir denetime bağlayın), ekran okuyucular alanla birlikte okur.",
  },
};

/** The help line of the fields (NumberField, TextField, and RFC-0053's in `forms.ts`). */
export const help = {
  type: "string" as const,
  maxLength: 200,
  description: {
    en: "A line under the field saying what to enter; screen readers read it with the field.",
    tr: "Alanın altında neyin girileceğini söyleyen satır; ekran okuyucular alanla birlikte okur.",
  },
};

/** Whether a field is invalid. */
export const invalid = {
  type: "boolean" as const,
  description: {
    en: "True marks the field invalid and shows error; bind it to a check so it follows the reader's input.",
    tr: "True alanı geçersiz işaretler ve error'u gösterir; okurun girdisini izlesin diye bir denetime bağlayın.",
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
      label: {
        ...label(80),
        description: {
          en: "The group's name, shown above the options and read by screen readers (e.g. Billing). Without it the options have no name.",
          tr: "Grubun adı; seçeneklerin üstünde görünür, ekran okuyucular okur (ör. Faturalama). Olmadan seçeneklerin adı olmaz.",
        },
      },
      options: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 60 },
        minItems: 2,
        maxItems: 8,
        description: {
          en: "The 2–8 choices, in order, as short words; the chosen one is written to value as it is.",
          tr: "Sırayla 2–8 kısa seçenek; seçilen, value'ya olduğu gibi yazılır.",
        },
      },
      value: {
        type: "string",
        maxLength: 60,
        description: {
          en: "The chosen option, one of options; bind it ({path}) so visible, choose or calculate can read the choice.",
          tr: "Seçili seçenek, options'tan biri; visible, choose veya calculate okuyabilsin diye {path} ile bağlayın.",
        },
      },
    },
    ["options", "value"],
  ),
  children: "none",
  example: { props: { label: "Billing", options: ["monthly", "yearly"], value: "monthly" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "decide",
    needs: [
      "switch between a few short options, like monthly or yearly",
      "drive what a surface shows from one choice",
    ],
    not: "options that need longer labels or a list look → RadioGroup; more than 8 → Select",
    aliases: ["SegmentedControl"],
    suggestFor: ["ToggleGroup", "ButtonGroup"],
    cues: ["monthly", "yearly", "billing", "segmented", "toggle"],
  },
  docs: {
    summary: "A row of 2–8 short options, one chosen, written to the path value is bound to.",
    tier: "extended",
    topics: ["inputs", "bindings"],
    dont: [
      "Don't use Toggle for a single on/off choice → Switch or Checkbox",
      "Don't fake a Toggle with Buttons or Text",
    ],
    a11y: "Native radios: a fieldset whose legend is the label, one radio per option (visually hidden, its text styled as the button); arrow keys move the choice. Without a label the radios sit in a plain unnamed group.",
    noJs: "The options show with the starting value chosen and can be clicked, but nothing that depends on the choice changes.",
  },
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
      label: {
        ...label(80),
        description: {
          en: "The field's name, shown above the list and read by screen readers (e.g. Team size).",
          tr: "Alanın adı; listenin üstünde görünür, ekran okuyucular okur (ör. Ekip büyüklüğü).",
        },
      },
      options: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 80 },
        minItems: 1,
        maxItems: 50,
        description: {
          en: "The choices (1–50), in order; the chosen one is written to value as it is.",
          tr: "Seçenekler (1–50), sırayla; seçilen, value'ya olduğu gibi yazılır.",
        },
      },
      value: {
        type: "string",
        maxLength: 80,
        description: {
          en: "The chosen option; bind it ({path}). Start it at one of options, or at an empty string with a placeholder.",
          tr: "Seçili seçenek; {path} ile bağlayın. Seçeneklerden biriyle ya da placeholder ile boş metinle başlatın.",
        },
      },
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
      ...FILL_FORM_PROPS,
    },
    ["label", "options", "value"],
  ),
  children: "none",
  example: { props: { label: "Team size", options: ["1–5", "6–20", "21+"], value: "1–5" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "decide",
    needs: [
      "pick one from a long list of options",
      "choose a size, country or plan without taking space",
    ],
    not: "2–8 options the reader should see at once → RadioGroup or Toggle",
    suggestFor: ["Dropdown", "Combobox", "Picker"],
    cues: ["dropdown", "choose", "select", "country", "size"],
  },
  docs: {
    summary:
      "A native drop-down list: the reader picks one of up to 50 options, written to the path value is bound to.",
    tier: "extended",
    topics: ["inputs", "bindings"],
    dont: [
      "Don't use Select for two to four options → Toggle or RadioGroup",
      "Don't add a 'Choose…' option to options; use placeholder",
    ],
    a11y: "A native select inside a label element, so the label names it; the browser's own keyboard and screen-reader support apply. placeholder is a first disabled option.",
    noJs: "The list opens and shows the starting value, but nothing that depends on the choice changes.",
  },
  slot: "select",
  traits: { input: {}, formControl: true },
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
      label: {
        ...label(80),
        description: {
          en: "The slider's name, shown above it and read by screen readers (e.g. Seats).",
          tr: "Kaydırıcının adı; üstünde görünür, ekran okuyucular okur (ör. Koltuk sayısı).",
        },
      },
      min: {
        type: "number",
        description: {
          en: "The lowest value, at the start of the track.",
          tr: "En küçük değer, izin başında.",
        },
      },
      max: {
        type: "number",
        description: {
          en: "The highest value, at the end of the track.",
          tr: "En büyük değer, izin sonunda.",
        },
      },
      step: {
        type: "number",
        minimum: 0,
        description: {
          en: "How much one move changes the value: 1 when left out, 0 for any value.",
          tr: "Bir hareketin değeri ne kadar değiştirdiği: verilmezse 1, her değer için 0.",
        },
      },
      value: {
        type: "number",
        description: {
          en: "The starting value, between min and max; bind it ({path}) so results can use what the reader picks.",
          tr: "Başlangıç değeri, min ile max arasında; okurun seçtiğini sonuçlar kullanabilsin diye {path} ile bağlayın.",
        },
      },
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
  intent: {
    job: "compute",
    needs: [
      "let the reader set a number in a range by dragging",
      "pick a quantity like seats, months or budget",
    ],
    not: "an exact number the reader types → NumberField; a slideshow → Carousel",
    suggestFor: ["Range", "RangeSlider"],
    cues: ["slider", "range", "seats", "budget", "drag"],
  },
  docs: {
    summary:
      "A native range input between min and max; the value is written to its path and shown beside it.",
    tier: "extended",
    topics: ["inputs", "calculators"],
    dont: [
      "Don't use Slider for a slideshow → Carousel",
      "Don't use Slider when the exact number matters → NumberField",
    ],
    a11y: "A native range input inside a label element, so the label names it; arrow keys, Page Up/Down, Home and End move it. The shown number is hidden from screen readers (the input announces its value); valueText becomes aria-valuetext, kept equal to what is shown.",
    noJs: "The slider moves, but the number beside it stays at the starting value and nothing computed from it changes.",
  },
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
      label: {
        ...label(80),
        description: {
          en: "The field's name, shown above it and read by screen readers (e.g. Weight).",
          tr: "Alanın adı; üstünde görünür, ekran okuyucular okur (ör. Kilo).",
        },
      },
      value: {
        type: "number",
        description: {
          en: "Bind it ({path}): what the reader types is written there. Start the data at an empty string for a blank field.",
          tr: "{path} ile bağlayın: okurun yazdığı oraya yazılır. Boş alan için veriyi boş metinle başlatın.",
        },
      },
      min: {
        type: "number",
        description: {
          en: "The lowest number allowed; the field's arrows stop there.",
          tr: "İzin verilen en küçük sayı; alanın okları orada durur.",
        },
      },
      max: {
        type: "number",
        description: {
          en: "The highest number allowed; the field's arrows stop there.",
          tr: "İzin verilen en büyük sayı; alanın okları orada durur.",
        },
      },
      step: {
        type: "number",
        minimum: 0,
        description: {
          en: "How much the arrows change the number; when left out any decimal is allowed.",
          tr: "Okların sayıyı ne kadar değiştirdiği; verilmezse her ondalık kabul edilir.",
        },
      },
      unit: {
        type: "string",
        maxLength: 20,
        description: {
          en: "A short unit shown after the field (e.g. kg, %); it is not part of the value.",
          tr: "Alanın ardında görünen kısa birim (ör. kg, %); değerin parçası değildir.",
        },
      },
      placeholder: {
        type: "string",
        maxLength: 60,
        description: {
          en: "A hint shown while the field is empty (e.g. 70); never instead of the label.",
          tr: "Alan boşken görünen ipucu (ör. 70); asla etiketin yerine geçmez.",
        },
      },
      help,
      invalid,
      error,
      ...FILL_FORM_PROPS,
    },
    ["label", "value"],
  ),
  children: "none",
  example: {
    props: { label: "Weight", value: { path: "/weight" }, min: 30, max: 250, unit: "kg" },
  },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "compute",
    needs: [
      "let the reader type a number for a calculation",
      "enter an amount, weight, price or count",
    ],
    not: "one of a few fixed values → Toggle or RadioGroup; a rough number in a range → Slider",
    suggestFor: ["NumberInput"],
    cues: ["calculator", "number", "amount", "weight", "price", "quantity"],
  },
  docs: {
    summary:
      "A native number input; what the reader types is written to the path value is bound to, and nothing is sent anywhere.",
    tier: "extended",
    topics: ["inputs", "calculators"],
    dont: [
      "Don't put the unit in the label; use unit",
      "Don't start a blank field at 0; start its data at an empty string",
    ],
    a11y: "A native number input inside a label element, so the label names it (decimal keypad on phones); help and error are tied to it with aria-describedby, and invalid sets aria-invalid.",
    noJs: "The field can be typed in, but no result is computed; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "number-field",
  traits: { input: { model: "value" }, formControl: true },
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
      label: {
        ...label(80),
        description: {
          en: "The field's name, shown above it and read by screen readers (e.g. Your name).",
          tr: "Alanın adı; üstünde görünür, ekran okuyucular okur (ör. Adınız).",
        },
      },
      value: {
        type: "string",
        maxLength: 500,
        description: {
          en: "Bind it ({path}): what the reader types is written there; start the data at an empty string.",
          tr: "{path} ile bağlayın: okurun yazdığı oraya yazılır; veriyi boş metinle başlatın.",
        },
      },
      placeholder: {
        type: "string",
        maxLength: 60,
        description: {
          en: "A hint shown while the field is empty (e.g. Ada); never instead of the label.",
          tr: "Alan boşken görünen ipucu (ör. Ada); asla etiketin yerine geçmez.",
        },
      },
      maxLength: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        description: {
          en: "The most characters the reader can type (500 when left out).",
          tr: "Okurun yazabileceği en çok karakter (verilmezse 500).",
        },
      },
      minLength: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        description: {
          en: "The fewest characters a filled-in answer needs; the browser marks a shorter one.",
          tr: "Doldurulmuş bir yanıtın gereken en az karakteri; tarayıcı daha kısasını işaretler.",
        },
      },
      kind: {
        type: "string",
        enum: ["text", "email", "tel", "url"],
        description: {
          en: "text (the default), email, tel or url: each gives phones its keyboard, and email and url let the browser check the format.",
          tr: "text (varsayılan), email, tel veya url: her biri telefonlarda kendi klavyesini açar; email ve url'de tarayıcı biçimi denetler.",
        },
      },
      help,
      invalid,
      error,
      ...FILL_FORM_PROPS,
    },
    ["label", "value"],
  ),
  children: "none",
  example: { props: { label: "Your name", value: { path: "/name" }, placeholder: "Ada" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "compute",
    needs: [
      "let the reader type one line the surface uses",
      "personalise a preview with a name or email",
    ],
    not: "a number → NumberField; one of a few choices → Select or RadioGroup",
    aliases: ["Input"],
    suggestFor: ["TextInput"],
    cues: ["name", "email", "type", "text", "input"],
  },
  docs: {
    summary:
      "A native one-line text, email, phone or web address input; what the reader types is written to the path value is bound to, and nothing is sent anywhere.",
    tier: "extended",
    topics: ["inputs", "bindings"],
    dont: [
      "Don't use TextField to collect messages or sign-ups: nothing is sent anywhere",
      "Don't use TextField for several lines → TextArea",
    ],
    a11y: "A native text, email, tel or url input inside a label element, so the label names it; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.",
    noJs: "The field can be typed in, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "text-field",
  traits: { input: { model: "value" }, formControl: true },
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
  props: schema(
    {
      label: {
        ...label(120),
        description: {
          en: "The text beside the box saying what ticking it means (e.g. Include VAT); it names the checkbox.",
          tr: "Kutunun yanında işaretlemenin ne anlama geldiğini söyleyen metin (ör. KDV dahil); onay kutusunun adıdır.",
        },
      },
      checked: {
        type: "boolean",
        description: {
          en: "Whether it is ticked; bind it ({path}) to a true or false in the data so results can use it.",
          tr: "İşaretli olup olmadığı; sonuçlar kullanabilsin diye verideki bir true/false'a {path} ile bağlayın.",
        },
      },
      ...FIELD_FORM_PROPS,
    },
    ["label", "checked"],
  ),
  children: "none",
  example: { props: { label: "Include VAT", checked: { path: "/vat" } } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "decide",
    needs: [
      "let the reader switch one option on or off",
      "include an extra in a result, like VAT or an add-on",
    ],
    not: "one of several options → RadioGroup or Toggle",
    cues: ["include", "optional", "extra", "checkbox", "vat"],
  },
  docs: {
    summary:
      "A native checkbox with its label; ticked or not is written as true or false to the path checked is bound to.",
    tier: "extended",
    topics: ["inputs", "calculators"],
    dont: [
      "Don't use Checkbox for consent or terms: nothing is sent anywhere",
      "Don't use two Checkboxes for one either-or choice → Toggle or RadioGroup",
    ],
    a11y: "A native checkbox inside its label element, so the label names it and clicking anywhere on it toggles it; Space ticks it.",
    noJs: "The box can be ticked, but nothing that depends on it changes; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "checkbox",
  traits: { input: { model: "checked" }, formControl: true },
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
      label: {
        ...label(80),
        description: {
          en: "The question, shown as the group's legend and read by screen readers (e.g. Activity).",
          tr: "Soru; grubun başlığı olarak görünür, ekran okuyucular okur (ör. Hareketlilik).",
        },
      },
      value: {
        type: "string",
        maxLength: 60,
        description: {
          en: "The chosen option's value; bind it ({path}) so choose, visible or calculate can read it.",
          tr: "Seçili seçeneğin value'su; choose, visible veya calculate okuyabilsin diye {path} ile bağlayın.",
        },
      },
      options: {
        type: "array",
        minItems: 2,
        maxItems: 8,
        description: {
          en: "The 2–8 choices: value is what is written to the data, label what the reader sees.",
          tr: "2–8 seçenek: value veriye yazılan, label okurun gördüğüdür.",
        },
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
      variant: {
        type: "string",
        enum: ["list", "buttons"],
        description: {
          en: "list (the default) stacks the options with their circles; buttons shows them as a row of segmented buttons.",
          tr: "list (varsayılan) seçenekleri daireleriyle alt alta dizer; buttons bölümlü düğmeler satırı olarak gösterir.",
        },
      },
      help: {
        type: "string",
        maxLength: 200,
        description: {
          en: "A line under the options saying how to choose; screen readers read it with the group.",
          tr: "Seçeneklerin altında nasıl seçileceğini söyleyen satır; ekran okuyucular grupla birlikte okur.",
        },
      },
      ...FIELD_FORM_PROPS,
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
  intent: {
    job: "decide",
    needs: [
      "let the reader pick one of a few labelled options",
      "choose a plan, level or size that changes a result",
    ],
    not: "more than 8 options → Select; short single words in a compact row → Toggle",
    suggestFor: ["Radio", "RadioButtons", "ChoiceGroup"],
    cues: ["choose", "option", "plan", "level", "radio"],
  },
  docs: {
    summary:
      "Native radio buttons in a fieldset: one of 2–8 labelled options, its value written to the path value is bound to.",
    tier: "extended",
    topics: ["inputs", "calculators"],
    dont: [
      "Don't fake a choice with Buttons or Text → RadioGroup or Toggle",
      "Don't use RadioGroup when several options can be on → CheckboxGroup",
    ],
    a11y: "A fieldset whose legend is the label, one native radio per option inside its own label; arrow keys move the choice. help is tied to the group with aria-describedby.",
    noJs: "The options can be chosen, but nothing that depends on the choice changes; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "radio-group",
  traits: { input: { model: "value" }, formControl: true },
  parts: {
    root: { tag: "fieldset", legacyClass: "ch-radio" },
    label: { tag: "legend", legacyClass: "ch-field__label" },
    options: { tag: "span", legacyClass: "ch-radio__options" },
    option: { tag: "label", legacyClass: "ch-radio__option" },
    input: { tag: "input", native: ["checked"] },
    ...FIELD_HELP,
  },
});

/**
 * RFC-0055 §8 (catalog 1.2): an on/off switch in local mode, a native checkbox with
 * `role="switch"`. Not Toggle (a choice among a few options): no alias maps one to the other.
 * Form mode (`name`, `required`) comes with RFC-0053's fields.
 */
export const SWITCH = definePrimitive({
  name: "Switch",
  title: { en: "Switch", tr: "Anahtar" },
  description: {
    en: "Turns one setting of a tool on or off; bind checked: {path}.",
    tr: "Bir aracın tek bir ayarını açar veya kapatır; checked'i {path} ile bağlayın.",
  },
  category: "interactive",
  props: schema(
    {
      label: {
        ...label(120),
        description: {
          en: "What the switch turns on (e.g. Show prices with VAT); it names the switch.",
          tr: "Anahtarın neyi açtığı (ör. Fiyatları KDV'li göster); anahtarın adıdır.",
        },
      },
      checked: {
        type: "boolean",
        description: {
          en: "Whether it is on; bind it ({path}) to a true or false in the data so results can use it.",
          tr: "Açık olup olmadığı; sonuçlar kullanabilsin diye verideki bir true/false'a {path} ile bağlayın.",
        },
      },
      help: {
        ...help,
        description: {
          en: "A line under the switch saying what changes; screen readers read it with the switch.",
          tr: "Anahtarın altında neyin değiştiğini söyleyen satır; ekran okuyucular anahtarla birlikte okur.",
        },
      },
      ...FIELD_FORM_PROPS,
    },
    ["label", "checked"],
  ),
  children: "none",
  example: { props: { label: "Show yearly prices", checked: { path: "/yearly" } } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "decide",
    needs: ["turn one option on or off in a tool"],
    not: "one of several options → Toggle or RadioGroup; a ticked extra in a list → Checkbox",
    suggestFor: ["ToggleSwitch", "OnOff"],
    cues: ["on/off", "enable", "turn on", "dark mode"],
  },
  docs: {
    summary:
      "A native checkbox drawn as a switch (role switch); on or off is written as true or false to the path checked is bound to.",
    tier: "extended",
    topics: ["inputs", "calculators"],
    dont: [
      "Don't use Switch to pick one of several options → Toggle or RadioGroup",
      "Don't use Switch for consent or terms: nothing is sent anywhere",
    ],
    a11y: "A native checkbox with role switch inside its label, named by the label alone and described by help; Space turns it on or off and screen readers say on or off.",
    noJs: "The switch can be flipped, but nothing that depends on it changes; the surface shows a note that the tool needs JavaScript.",
  },
  slot: "switch",
  traits: { input: { model: "checked" }, formControl: true },
  parts: {
    root: { tag: "label" },
    control: { tag: "input", role: "switch", native: ["checked"] },
    label: { tag: "span" },
    help: { tag: "span" },
  },
});
