/**
 * RFC-0052 P1b: a gallery of every primitive's markup, for the renderer's markup tests. Each
 * catalog example drawn on its own (`primitiveHtml`), then a few surfaces that reach the parts an
 * example leaves out (heading effects, icons, help text, slides, overlays, ambient canvas).
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { SPECS } from "@cloudhal/core-ts/surfaces";
import type { PaginationLinks } from "../../src/kit-pagination.ts";
import type { MediaContext } from "../../src/media.ts";
import { primitiveHtml, renderSurface } from "../../src/surfaces.ts";

const ASSET = {
  id: "ast_example01",
  siteId: "site_01HZX8K3Q9EF",
  kind: "image",
  mediaType: "image/png",
  bytes: 10,
  sha256: "ab".repeat(32),
  slug: "loaf",
  image: { width: 800, height: 600 },
  alt: { en: "A loaf" },
  storage: { kind: "blob" },
  status: "active",
};

/** RFC-0055 §9: a Video's file and its English captions (the example's `ast_example02`/`03`). */
const FILM = {
  ...ASSET,
  id: "ast_example02",
  kind: "video",
  mediaType: "video/mp4",
  slug: "launch-film",
  image: undefined,
  sha256: "cd".repeat(32),
};
const CAPTIONS = {
  ...ASSET,
  id: "ast_example03",
  kind: "document",
  mediaType: "text/vtt",
  slug: "launch-film-en",
  image: undefined,
  sha256: "ef".repeat(32),
};

export const GALLERY_MEDIA: MediaContext = {
  assets: new Map([
    ["ast_example01", ASSET as never],
    ["ast_example02", FILM as never],
    ["ast_example03", CAPTIONS as never],
  ]) as never,
  // RFC-0055 §3: the page's trail a Breadcrumb draws (`routeTrail`), its own `items` in the middle.
  trail: [
    { name: "Gallery", href: "/" },
    { name: "Docs", href: "/docs" },
    { name: "Primitives", href: "/docs/primitives" },
  ],
  // RFC-0053 §2: the page a Form posts under, on a site that takes posts.
  forms: { node: "page_gallery01", on: true },
};

/** RFC-0055 §2: a Pagination's links in the gallery: page 5 of 10, so both gaps and both ends show. */
export const GALLERY_PAGING: PaginationLinks = {
  page: 5,
  pages: 10,
  href: (n) => (n === 1 ? "/blog" : `/blog/page/${n}`),
};

const surface = (
  id: string,
  components: SurfaceComponent[],
  data?: Record<string, unknown>,
): SurfaceSection => ({
  id,
  kind: "surface",
  catalog: "blog@1",
  components: components as SurfaceSection["components"],
  ...(data ? { data } : {}),
});

/** Every primitive's catalog example, drawn on its own, one per line. */
export function exampleGallery(media: MediaContext = GALLERY_MEDIA): string {
  const draw = (name: string, props: Record<string, unknown>) =>
    primitiveHtml(
      {
        id: name.toLowerCase(),
        component: name,
        props,
        // a Stepper's list of steps is drawn from its Fieldsets' labels (RFC-0053 §1 stage C)
        children:
          name === "Stepper"
            ? (["You", "When"].map((label, i) => ({
                id: `step${i + 1}`,
                component: "Fieldset",
                props: { label },
                children: [],
              })) as never[]) // only the label is read
            : [],
        // a Pagination draws from the page's links (`SurfaceNode.paging`)
        ...(name === "Pagination" ? { paging: GALLERY_PAGING } : {}),
      },
      "ch-sec_gallery001",
      media,
    );
  return SPECS.map(
    (s) =>
      `<!-- ${s.name} -->${draw(s.name, { ...s.example.props })}${
        // compact's status line is a part the numbers example leaves out
        s.name === "Pagination"
          ? draw(s.name, { ...s.example.props, variant: "compact" })
          : // an Avatar's photo is a part the initials example leaves out
            s.name === "Avatar"
            ? draw(s.name, { ...s.example.props, asset: "asset:ast_example01" })
            : // and a Switch's help line the example leaves out
              s.name === "Switch"
              ? draw(s.name, { ...s.example.props, help: "Prices are per year." })
              : // a sortable Table's status line and sorted header (RFC-0055 §10)
                s.name === "Table"
                ? draw(s.name, {
                    ...s.example.props,
                    rows: [
                      { name: "Pro", price: 12 },
                      { name: "Free", price: 0 },
                    ],
                    columns: [
                      { field: "name", label: "Plan", sortable: true },
                      {
                        field: "price",
                        label: "Price",
                        align: "end",
                        format: "currency",
                        currency: "USD",
                        sortable: true,
                      },
                    ],
                    sort: { field: "price", order: "ascending" },
                  })
                : // a Video's visible caption, and its ambient playback
                  s.name === "Video"
                  ? draw(s.name, { ...s.example.props, caption: "Two minutes." }) +
                    draw(s.name, { ...s.example.props, playback: "ambient" })
                  : // RFC-0053 §1: the fields' help and error, and a Fieldset's help
                    s.name === "TextArea" || s.name === "DateField" || s.name === "CheckboxGroup"
                    ? draw(s.name, {
                        ...s.example.props,
                        help: "Kept in this browser.",
                        invalid: true,
                        error: "Fill this in.",
                      })
                    : s.name === "Fieldset"
                      ? draw(s.name, { ...s.example.props, help: "Both days count." })
                      : // RFC-0057 §8: a newsletter Form's consent box
                        s.name === "Form"
                        ? draw(s.name, { ...s.example.props, purpose: "newsletter" })
                        : ""
      }`,
  ).join("\n");
}

/**
 * RFC-0055 §10 "Live redraw" (P5g-b): a monthly/yearly Toggle read through `choose` picks the
 * price column, and surface.12 has the table module draw the rows again, in the reader's order.
 */
const priceColumns = (field: string) => [
  { field: "name", label: "Plan", sortable: true },
  { field, label: "Price", format: "currency", currency: "USD", align: "end", sortable: true },
];
export const LIVE_TABLE: SurfaceSection = surface(
  "sec_gallery006",
  [
    { id: "root", component: "Stack", children: ["billing", "plans"] },
    {
      id: "billing",
      component: "Toggle",
      props: { label: "Billing", options: ["monthly", "yearly"], value: { path: "/billing" } },
    },
    {
      id: "plans",
      component: "Table",
      props: {
        caption: "Plans",
        rows: { path: "/plans" },
        columns: {
          call: "choose",
          args: {
            value: { path: "/billing" },
            cases: { monthly: { path: "/columns/monthly" }, yearly: { path: "/columns/yearly" } },
          },
        },
        sort: { field: "name", order: "ascending" },
      },
    },
  ],
  {
    billing: "monthly",
    plans: [
      { name: "Team", monthly: 30, yearly: 300 },
      { name: "Free", monthly: 0, yearly: 0 },
      { name: "Pro", monthly: 12, yearly: 99 },
    ],
    columns: { monthly: priceColumns("monthly"), yearly: priceColumns("yearly") },
  },
);

const RICH: SurfaceSection[] = [
  surface(
    "sec_gallery002",
    [
      {
        id: "root",
        component: "Stack",
        props: { gap: "m" },
        children: [
          "h1",
          "h2",
          "h3",
          "h4",
          "t1",
          "b1",
          "b2",
          "b3",
          "l1",
          "bd",
          "st",
          "ic",
          "li",
          "lo",
          "q",
          "cd",
          "bn",
          "im",
          "tg",
          "tg2",
          "nf",
          "tf",
          "rg",
          "cb",
          "se",
          "sl",
          "ch",
          "tb",
          "co",
          "mq",
          "sp",
          "sc",
          "tabs",
          "acc",
          "dlg",
          "drw",
          "pop",
          "tip",
          "lb",
        ],
      },
      {
        id: "h1",
        component: "Heading",
        props: { text: "Plans for *every* team", effect: "highlight", level: 1 },
      },
      { id: "h2", component: "Heading", props: { text: "Bright", effect: "gradient-text" } },
      {
        id: "h3",
        component: "Heading",
        props: { text: "Made for {words} today", effect: "rotate-words", words: ["you", "us"] },
      },
      {
        id: "h4",
        component: "Heading",
        props: { text: "Split in words", level: 3 },
        motion: { reveal: "split-words" },
      } as SurfaceComponent,
      {
        id: "t1",
        component: "Text",
        props: { text: "Chars", muted: true },
        motion: { reveal: "split-chars" },
      } as SurfaceComponent,
      {
        id: "b1",
        component: "Button",
        props: { label: "Go", href: "/go", variant: "ghost", icon: "check", iconPosition: "end" },
      },
      {
        id: "b2",
        component: "Button",
        props: { label: "Open", icon: "plus", onClick: { action: "open", target: "dlg" } },
      },
      {
        id: "b3",
        component: "Button",
        props: { label: "More", onClick: { action: "open", target: "pop" } },
      },
      { id: "l1", component: "Link", props: { label: "Help", href: "/help" } },
      { id: "bd", component: "Badge", props: { label: "New", tone: "info", icon: "star" } },
      {
        id: "st",
        component: "Stat",
        props: { value: "12", label: "Sites", icon: "globe", detail: "this week" },
      },
      { id: "ic", component: "Icon", props: { name: "check", label: "Done", size: "l" } },
      { id: "li", component: "List", props: { items: ["One", "Two"], marker: "check" } },
      { id: "lo", component: "List", props: { items: ["A", "B"], ordered: true } },
      { id: "q", component: "Quote", props: { text: "Yes.", cite: "Ada", role: "Editor" } },
      { id: "cd", component: "Card", props: { href: "/card", surface: "raised" } },
      {
        id: "bn",
        component: "Band",
        props: { surface: "muted", ambient: { kind: "particles", preset: "dots" } },
      },
      { id: "im", component: "Image", props: { asset: "asset:ast_example01", alt: "Bread" } },
      {
        id: "tg",
        component: "Toggle",
        props: { label: "Billing", options: ["a", "b"], value: "a" },
      },
      { id: "tg2", component: "Toggle", props: { options: ["x", "y"], value: "y" } },
      {
        id: "nf",
        component: "NumberField",
        props: {
          label: "Kg",
          unit: "kg",
          help: "Your weight",
          invalid: true,
          error: "Enter your weight",
          min: 1,
          value: { path: "/kg" },
        },
      },
      {
        id: "tf",
        component: "TextField",
        props: {
          label: "Name",
          help: "Full name",
          value: { path: "/name" },
          invalid: { path: "/vat" },
          error: "Enter your name",
        },
      },
      {
        id: "rg",
        component: "RadioGroup",
        props: {
          label: "Pick",
          help: "One only",
          variant: "buttons",
          options: [
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ],
          value: { path: "/pick" },
        },
      },
      { id: "cb", component: "Checkbox", props: { label: "VAT", checked: { path: "/vat" } } },
      {
        id: "se",
        component: "Select",
        props: { label: "Size", options: ["s", "m"], value: "", placeholder: "Pick a size" },
      },
      { id: "sl", component: "Slider", props: { label: "Seats", min: 1, max: 9, value: 3 } },
      {
        id: "ch",
        component: "Chart",
        props: {
          kind: "bar",
          title: "Readers",
          data: { path: "/readers" },
          x: "m",
          series: [{ field: "r", label: "Readers" }],
          caption: "Two months",
        },
      },
      {
        id: "tb",
        component: "Table",
        props: {
          caption: "Plans",
          striped: true,
          columns: [
            { field: "n", label: "Name" },
            { field: "p", label: "Price", format: "number", align: "end" },
          ],
          rows: { path: "/plans" },
          highlight: { field: "n", equals: "Pro" },
        },
      },
      { id: "co", component: "Counter", props: { value: 1200, suffix: "+", label: "Users" } },
      { id: "mq", component: "Marquee", props: { speed: "slow" }, children: ["m1", "m2", "m3"] },
      { id: "m1", component: "Text", props: { text: "One" } },
      { id: "m2", component: "Text", props: { text: "Two" } },
      { id: "m3", component: "Text", props: { text: "Three" } },
      { id: "sp", component: "ScrollProgress", props: { tone: "brand" } },
      {
        id: "sc",
        component: "Scrolly",
        props: { side: "end", step: { path: "/step" } },
        children: ["sv", "s1", "s2"],
      },
      { id: "sv", component: "Text", props: { text: "In view" } },
      { id: "s1", component: "Step", children: ["s1t"] },
      { id: "s1t", component: "Text", props: { text: "One" } },
      { id: "s2", component: "Step", children: ["s2t"] },
      { id: "s2t", component: "Text", props: { text: "Two" } },
      { id: "tabs", component: "Tabs", children: ["p1", "p2"] },
      { id: "p1", component: "TabPanel", props: { label: "Monthly" }, children: ["p1t"] },
      { id: "p1t", component: "Text", props: { text: "Monthly price" } },
      { id: "p2", component: "TabPanel", props: { label: "Yearly" }, children: ["p2t"] },
      { id: "p2t", component: "Text", props: { text: "Yearly price" } },
      { id: "acc", component: "Accordion", children: ["d1", "d2"] },
      { id: "d1", component: "Disclosure", props: { summary: "Q1", open: true }, children: ["a1"] },
      { id: "a1", component: "Text", props: { text: "A1" } },
      { id: "d2", component: "Disclosure", props: { summary: "Q2" }, children: ["a2"] },
      { id: "a2", component: "Text", props: { text: "A2" } },
      {
        id: "dlg",
        component: "Dialog",
        props: { title: "Terms", description: "What you agree to", size: "m" },
        children: ["ok"],
      },
      { id: "ok", component: "Button", props: { label: "OK", onClick: { action: "close" } } },
      {
        id: "drw",
        component: "Drawer",
        props: { title: "Filters", description: "Narrow the list", placement: "start" },
        children: ["dt"],
      },
      { id: "dt", component: "Text", props: { text: "Filter" } },
      { id: "pop", component: "Popover", props: { placement: "top" }, children: ["pt"] },
      { id: "pt", component: "Text", props: { text: "Detail" } },
      { id: "tip", component: "Tooltip", props: { text: "From $9", for: "l1" } },
      {
        id: "lb",
        component: "Lightbox",
        props: {
          title: "Bakery",
          items: [
            { asset: "asset:ast_example01", alt: "One", caption: "First" },
            { asset: "asset:ast_example01", alt: "Two" },
          ],
        },
      },
    ] as SurfaceComponent[],
    {
      kg: 70,
      name: "Ada",
      pick: "b",
      vat: true,
      step: 0,
      readers: [
        { m: "Jan", r: 3 },
        { m: "Feb", r: 5 },
      ],
      plans: [{ n: "Pro", p: 9 }],
    },
  ),
  surface("sec_gallery003", [
    {
      id: "root",
      component: "Carousel",
      props: {
        label: "Hero",
        variant: "hero",
        aspect: "16:9",
        autoplay: "slow",
        loop: true,
        markers: "dots",
      },
      children: ["c1", "c2"],
    },
    { id: "c1", component: "Text", props: { text: "Slide one" } },
    { id: "c2", component: "Image", props: { asset: "asset:ast_example01", alt: "Bread" } },
  ]),
  surface("sec_gallery004", [
    {
      id: "root",
      component: "Carousel",
      props: { label: "Bakery", variant: "gallery", aspect: "4:3", markers: "thumbs" },
      children: ["g1", "g2"],
    },
    { id: "g1", component: "Image", props: { asset: "asset:ast_example01", alt: "A" } },
    { id: "g2", component: "Image", props: { asset: "asset:ast_example01", alt: "B" } },
  ]),
  // A live surface: bound text, models and computed invalid states.
  surface(
    "sec_gallery005",
    [
      { id: "root", component: "Stack", children: ["tf", "sl", "ct", "tx", "cb"] },
      {
        id: "tf",
        component: "TextField",
        props: { label: "Name", value: { path: "/name" }, help: "Yours" },
      },
      {
        id: "sl",
        component: "Slider",
        props: { label: "N", min: 0, max: 9, value: { path: "/n" } },
      },
      { id: "ct", component: "Counter", props: { value: { path: "/n" }, label: "Count" } },
      { id: "tx", component: "Text", props: { text: { path: "/name" } } },
      { id: "cb", component: "Checkbox", props: { label: "VAT", checked: { path: "/vat" } } },
    ],
    { name: "Ada", n: 3, vat: true },
  ),
  LIVE_TABLE,
];

/** The rich surfaces, drawn with `renderSurface`, one per line. */
export function richGallery(media: MediaContext = GALLERY_MEDIA): string {
  return RICH.map((s) => renderSurface(s, { media })).join("\n");
}

/** The whole gallery: every example, then the rich surfaces. */
export const galleryHtml = (media: MediaContext = GALLERY_MEDIA) =>
  `${exampleGallery(media)}\n${richGallery(media)}\n`;
