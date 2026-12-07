/**
 * RFC-0052 §8: the gallery fixture, generated from the specs (never written by hand). For each
 * primitive: its catalog `example`, then one variant per enum value and per boolean prop of its
 * props schema, flipped one at a time from the example; children by its child rule. Each case is
 * one surface, drawn in every markup version and in `en`, `ar` and `de`.
 *
 * A few primitives cannot stand alone (a TabPanel lives in Tabs, a Tooltip points at a trigger);
 * `CONTEXT` puts them where they belong. A few values only make sense with another prop
 * (`NEEDS`); each case is checked to be a valid surface, so the fixture can't drift into
 * drawing drop markers instead of primitives.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import type { MarkupVersion, PrimitiveSpec } from "@cloudhal/core-ts/surfaces";
import { SPECS } from "@cloudhal/core-ts/surfaces";
import type { MediaContext } from "../../src/media.ts";
import { renderSurface } from "../../src/surfaces.ts";
import { GALLERY_MEDIA, GALLERY_PAGING } from "./primitive-gallery.ts";

/** The markup versions a theme can render (RFC-0052 §6: 2 since P3). */
export const MARKUPS: readonly MarkupVersion[] = [1, 2];
export const LOCALES = ["en", "ar", "de"] as const;
export type GalleryLocale = (typeof LOCALES)[number];

/** The data every example's bindings read. */
const DATA: Record<string, unknown> = {
  weight: 70,
  name: "Ada",
  vat: true,
  activity: "low",
  step: 0,
  yes: true,
  no: false,
  months: [
    { month: "Jan", readers: 3 },
    { month: "Feb", readers: 5 },
  ],
  plans: [
    { name: "Pro", price: 9 },
    { name: "Team", price: 29 },
  ],
  // RFC-0055 §2: the entry list a Pagination pages (`GALLERY_PAGING` is its page 5 of 10).
  posts: { $source: "entries", query: { collection: "posts", limit: 10 } },
};

type Component = SurfaceComponent & { props?: Record<string, unknown>; children?: string[] };

const text = (id: string, words: string): Component => ({
  id,
  component: "Text",
  props: { text: words },
});

/** Children for an `any` rule, where a primitive needs more than one Text. */
const ANY_CHILDREN: Readonly<Record<string, (id: string) => Component[]>> = {
  // RFC-0027: a carousel of images, so a gallery's thumbnails have something to show.
  Carousel: (id) =>
    [1, 2].map((i) => ({
      id: `${id}-s${i}`,
      component: "Image",
      props: { asset: "asset:ast_example01", alt: `Slide ${i} photo` },
    })),
  Marquee: (id) => [1, 2, 3].map((i) => text(`${id}-m${i}`, `Item ${i}`)),
  // RFC-0053 §1: a Form holds at least one named field (one required email, for any purpose).
  Form: (id) => [
    {
      id: `${id}-email`,
      component: "TextField",
      props: {
        label: "Email",
        name: "email",
        kind: "email",
        value: "",
        autocomplete: "email",
        // RFC-0057 §8: a newsletter Form's email field is required
        required: true,
      },
    },
  ],
  // The first child stays in view; the Steps scroll past.
  Scrolly: (id) => [
    text(`${id}-view`, "In view"),
    ...[1, 2].map((i) => ({
      id: `${id}-step${i}`,
      component: "Step",
      children: [`${id}-step${i}-t`],
    })),
    ...[1, 2].map((i) => text(`${id}-step${i}-t`, `Step ${i} text`)),
  ],
};

/** A primitive's children by its rule: none, one Text (or `ANY_CHILDREN`), or two of each kind. */
function childrenOf(spec: PrimitiveSpec, id: string): Component[] {
  if (spec.children === "none") return [];
  if (spec.children === "any")
    return ANY_CHILDREN[spec.name]?.(id) ?? [text(`${id}-t`, `${spec.name} content`)];
  return spec.children.flatMap((name, k) =>
    [1, 2].flatMap((i) => instance(specNamed(name), `${id}-k${k}i${i}`)),
  );
}

/** One instance of a primitive: its example's props, and its children. */
function instance(spec: PrimitiveSpec, id: string, props?: Record<string, unknown>): Component[] {
  const kids = childrenOf(spec, id);
  const own = kids.filter((c) => !kids.some((p) => p.children?.includes(c.id)));
  return [
    {
      id,
      component: spec.name,
      props: { ...(props ?? spec.example.props) },
      ...(own.length ? { children: own.map((c) => c.id) } : {}),
    },
    ...kids,
  ];
}

function specNamed(name: string): PrimitiveSpec {
  const spec = SPECS.find((s) => s.name === name);
  if (!spec) throw new Error(`no spec ${name}`);
  return spec;
}

/**
 * Primitives that only draw inside something: the components around the case (`it`), rooted at
 * `root`, so the surface is valid and every idref has its target.
 */
const CONTEXT: Readonly<Record<string, (it: Component[]) => Component[]>> = {
  TabPanel: (it) => [
    { id: "root", component: "Tabs", children: ["it", "ctx-p"] },
    ...it,
    ...instance(specNamed("TabPanel"), "ctx-p", { label: "Yearly" }),
  ],
  Step: (it) => [
    {
      id: "root",
      component: "Scrolly",
      props: { step: { path: "/step" } },
      children: ["ctx-v", "it", "ctx-s"],
    },
    text("ctx-v", "In view"),
    ...it,
    { id: "ctx-s", component: "Step", children: ["ctx-st"] },
    text("ctx-st", "Next step"),
  ],
  Tooltip: (it) => [
    { id: "root", component: "Row", children: ["price-note", "it"] },
    { id: "price-note", component: "Link", props: { label: "Pricing", href: "/pricing" } },
    ...it,
  ],
  Lightbox: (it) => [{ id: "root", component: "Row", children: ["it"] }, ...it],
  // RFC-0053 §1 stage C: a Stepper stands directly in a Form, which holds a field.
  Stepper: (it) => [
    {
      id: "root",
      component: "Form",
      props: { ...specNamed("Form").example.props },
      children: ["ctx-name", "it"],
    },
    { id: "ctx-name", component: "TextField", props: { label: "Name", name: "name" } },
    ...it,
  ],
  ...Object.fromEntries(
    ["Dialog", "Drawer", "Popover"].map((name) => [
      name,
      (it: Component[]) => [
        { id: "root", component: "Row", children: ["opener", "it"] },
        {
          id: "opener",
          component: "Button",
          props: { label: "Open", onClick: { action: "open", target: "it" } },
        },
        ...it,
      ],
    ]),
  ),
};

/**
 * Values that need another prop to mean anything (a check refuses them alone): `<Spec>.<prop>=<value>`
 * → the props added with the flip.
 */
const NEEDS: Readonly<Record<string, Record<string, unknown>>> = {
  "Heading.effect=rotate-words": { text: "Plans for {words}", words: ["teams", "you"] },
  "Carousel.loop=true": { variant: "hero", aspect: "16:9" },
  "Carousel.autoplay=slow": { variant: "hero", aspect: "16:9" },
  "Carousel.autoplay=normal": { variant: "hero", aspect: "16:9" },
  "Carousel.variant=hero": { aspect: "16:9" },
  "Carousel.variant=gallery": { aspect: "4:3" },
  "Carousel.markers=thumbs": { variant: "gallery", aspect: "4:3" },
  // `natural` drops the frame, so a ratio is refused.
  "Image.fit=natural": { ratio: undefined },
  // Catalog 1.1's field helper: an invalid field shows its error (the `error` part).
  "TextField.invalid=true": { error: "Enter your name" },
  "NumberField.invalid=true": { error: "Enter a weight from 30 to 250" },
  // The position only shows with an icon.
  "Button.iconPosition=start": { icon: "arrow-right" },
  "Button.iconPosition=end": { icon: "arrow-right" },
  // `surface` wins over the older `tone` (RFC-0023 §4), so the flip drops it.
  ...Object.fromEntries(
    ["Band", "Card"].flatMap((name) =>
      ["brand", "inverse", "muted", "surface"].map((v) => [
        `${name}.tone=${v}`,
        { surface: undefined },
      ]),
    ),
  ),
};

const isBinding = (v: unknown): v is { path: string } =>
  typeof v === "object" && v !== null && typeof (v as { path?: unknown }).path === "string";

/** A boolean's flip: the other value, or for a bound prop, a binding to the other value. */
function flipBoolean(v: unknown): { name: boolean; value: unknown } {
  if (!isBinding(v)) return { name: v !== true, value: v !== true };
  const now = DATA[v.path.slice(1)] === true;
  return { name: !now, value: { path: now ? "/no" : "/yes" } };
}

export interface Variant {
  /** `example`, or `<prop>=<value>`. */
  readonly name: string;
  readonly prop?: string;
  readonly props: Record<string, unknown>;
  /** The example with the flip's `NEEDS` but without the flip: what a dead-prop check compares. */
  readonly base: Record<string, unknown>;
}

const defined = (props: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined));

/** The example, then one flip per enum value and per boolean prop. */
export function variantsOf(spec: PrimitiveSpec): Variant[] {
  const example = spec.example.props;
  const out: Variant[] = [{ name: "example", props: { ...example }, base: { ...example } }];
  for (const [prop, schema] of Object.entries(spec.props.properties)) {
    const values: { name: unknown; value: unknown }[] =
      schema.type === "boolean"
        ? [flipBoolean(example[prop])]
        : schema.type === "string" && schema.enum
          ? schema.enum.filter((v) => v !== example[prop]).map((v) => ({ name: v, value: v }))
          : [];
    for (const { name: shown, value } of values) {
      const name = `${prop}=${String(shown)}`;
      const base = defined({ ...example, ...NEEDS[`${spec.name}.${name}`] });
      out.push({ name, prop, props: { ...base, [prop]: value }, base });
    }
  }
  return out;
}

/** A variant as a surface: the primitive, its children, and any context around it. */
export function variantSection(spec: PrimitiveSpec, v: Variant): SurfaceSection {
  const context = CONTEXT[spec.name];
  const it = instance(spec, context ? "it" : "root", v.props);
  return {
    id: `sec_gal_${spec.slot}`,
    kind: "surface",
    catalog: "blog@1",
    components: (context?.(it) ?? it) as SurfaceSection["components"],
    data: DATA,
  };
}

export interface GalleryCase {
  readonly spec: PrimitiveSpec;
  readonly variant: Variant;
  readonly markup: MarkupVersion;
  readonly locale: GalleryLocale;
  readonly section: SurfaceSection;
  readonly label: string;
}

/** Every case: spec × variant × markup × locale. */
export function galleryCases(): GalleryCase[] {
  const out: GalleryCase[] = [];
  for (const spec of SPECS)
    for (const variant of variantsOf(spec)) {
      const section = variantSection(spec, variant);
      for (const markup of MARKUPS)
        for (const locale of LOCALES)
          out.push({
            spec,
            variant,
            markup,
            locale,
            section,
            label: `${spec.name} ${variant.name} m${markup} ${locale}`,
          });
    }
  return out;
}

/** A case drawn the way a page draws it. */
export function renderCase(c: GalleryCase, media: MediaContext = GALLERY_MEDIA): string {
  const paging = { section: c.section.id, key: "posts", links: GALLERY_PAGING };
  return renderSurface(c.section, {
    media: { ...media, locale: c.locale, markup: c.markup, paging },
  });
}

/** Every string an agent wrote into the surface (props and data), and the media's alt text. */
export function agentWords(section: SurfaceSection): string[] {
  const out: string[] = ["A loaf"];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x);
  };
  for (const c of section.components) walk((c as Component).props);
  walk(section.data);
  return out;
}
