/**
 * Navigation primitives (RFC-0055 §2–§3, catalog 1.2): Pagination pages one of the surface's
 * entry sources by path (`/…/page/<n>`); Breadcrumb shows the page's place in the site, the same
 * trail as its BreadcrumbList (`routeTrail`). No `ch-` classes: they style through `data-slot` (#413 §4.1).
 */

import { schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

export const PAGINATION = definePrimitive({
  name: "Pagination",
  title: { en: "Pagination", tr: "Sayfalama" },
  description: {
    en: "Pages one of the surface's entry lists (`source`, a `$source` key of this surface's data): each page of the list is its own address, /blog/page/2 and on, and these are the links between them. One per page, page surfaces only; the list's `limit` is the page size.",
    tr: "Yüzeyin bir yazı listesini (`source`, bu yüzeyin verisindeki bir `$source` anahtarı) sayfalara böler: her sayfanın kendi adresi vardır (/blog/page/2 …) ve bunlar aralarındaki bağlantılardır. Sayfa başına bir tane, yalnızca sayfa yüzeylerinde; listenin `limit` değeri sayfa boyudur.",
  },
  category: "interactive",
  props: schema(
    {
      source: {
        type: "string",
        minLength: 1,
        maxLength: 64,
        title: { en: "List", tr: "Liste" },
        description: {
          en: "The data key of the entry list to page: a `$source: entries` value of this surface's data.",
          tr: "Sayfalanacak yazı listesinin veri anahtarı: bu yüzeyin verisindeki bir `$source: entries` değeri.",
        },
      },
      variant: {
        type: "string",
        enum: ["numbers", "compact"],
        description: {
          en: "numbers lists the pages with gaps (1 … 4 5 6 … 10); compact shows only Previous, Page 2 of 7 and Next.",
          tr: "numbers sayfaları aralıklarla listeler (1 … 4 5 6 … 10); compact yalnızca Önceki, Sayfa 2 / 7 ve Sonraki'yi gösterir.",
        },
      },
      siblings: {
        type: "integer",
        minimum: 0,
        maximum: 2,
        description: {
          en: "How many page numbers show on each side of the current one (numbers only); 1 when left out.",
          tr: "Geçerli sayfanın her iki yanında kaç sayfa numarası görünür (yalnızca numbers); verilmezse 1.",
        },
      },
      align: {
        type: "string",
        enum: ["start", "center", "end"],
        description: {
          en: "Where the links sit in the row: start, center or end.",
          tr: "Bağlantıların satırdaki yeri: start, center ya da end.",
        },
      },
    },
    ["source"],
  ),
  children: "none",
  example: { props: { source: "posts", variant: "numbers", align: "center" } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "navigate",
    needs: ["page through a long list of posts"],
    not: "a few items the reader swipes through → Carousel; moving between steps of one story → Scrolly",
    suggestFor: ["Pager", "PageNumbers"],
    cues: ["pagination", "pages", "page 2", "older posts", "next page", "pager"],
  },
  docs: {
    summary:
      "Links between the pages of one entry list on this surface, each page its own address.",
    tier: "extended",
    topics: ["bindings"],
    dont: [
      "Don't add a second Pagination to a page",
      "Don't use it in an entry body: bodies can't list entries",
    ],
    a11y: 'A nav landmark named "Pages" in the page\'s language; each number link is named "Page n" and the current one has aria-current=page. At an end, Previous or Next is plain text, never a dead link.',
    noJs: "Plain links to /…/page/<n>; nothing else exists.",
  },
  slot: "pagination",
  strings: [
    "pagination",
    "paginationPrevious",
    "paginationNext",
    "paginationPage",
    "paginationStatus",
  ],
  parts: {
    root: { tag: "nav" },
    list: { tag: "ul" },
    previous: { tag: "a" },
    item: { tag: "a" },
    ellipsis: { tag: "span" },
    status: { tag: "span" },
    next: { tag: "a" },
  },
});

export const BREADCRUMB = definePrimitive({
  name: "Breadcrumb",
  title: { en: "Breadcrumb", tr: "İçerik haritası" },
  description: {
    en: "Shows where this page sits in the site: Home, the pages above it, then this page. Without `items` it draws the page's own trail; with them, Home, the items and this page's title. Its list is the page's BreadcrumbList too. One per page, page surfaces only.",
    tr: "Bu sayfanın sitedeki yerini gösterir: Ana sayfa, üstündeki sayfalar, sonra bu sayfa. `items` olmadan sayfanın kendi yolunu çizer; verilirse Ana sayfa, öğeler ve bu sayfanın başlığı. Listesi sayfanın BreadcrumbList'i de olur. Sayfa başına bir tane, yalnızca sayfa yüzeylerinde.",
  },
  category: "interactive",
  props: schema({
    items: {
      type: "array",
      minItems: 1,
      maxItems: 5,
      description: {
        en: "The steps between Home and this page, in order; each a label and a path on this site such as /docs. Left out, the trail follows the site's pages.",
        tr: "Ana sayfa ile bu sayfa arasındaki adımlar, sırayla; her biri bir etiket ve bu sitede /docs gibi bir yol. Verilmezse yol sitenin sayfalarını izler.",
      },
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "href"],
        properties: {
          label: { type: "string", minLength: 1, maxLength: 60 },
          href: { type: "string", format: "path", maxLength: 2048 },
        },
      },
    },
    separator: {
      type: "string",
      enum: ["chevron", "slash"],
      description: {
        en: "The mark between steps: chevron (›, mirrored right to left) or slash (/); chevron when left out.",
        tr: "Adımlar arasındaki işaret: chevron (›, sağdan sola yansıtılır) ya da slash (/); verilmezse chevron.",
      },
    },
  }),
  children: "none",
  example: { props: { items: [{ label: "Docs", href: "/docs" }], separator: "chevron" } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "navigate",
    needs: ["show where this page sits in the site"],
    not: "the site's menus → the chrome (set_chrome); links between pages of a list → Pagination",
    suggestFor: ["Breadcrumbs", "Crumbs"],
    cues: ["breadcrumb", "breadcrumbs", "you are here", "trail", "back to section"],
  },
  docs: {
    summary: "The page's place in the site, Home first, the same trail search engines read.",
    tier: "extended",
    dont: [
      "Don't add a second Breadcrumb to a page",
      "Don't link outside the site: steps are site paths such as /docs",
      "Don't use it in an entry body: articles get their trail from the theme",
    ],
    a11y: 'A nav landmark named "Breadcrumb" in the page\'s language over an ordered list; the last step is this page, plain text with aria-current=page. Separators are CSS, never read out.',
    noJs: "Plain links; nothing else exists.",
  },
  slot: "breadcrumb",
  strings: ["breadcrumb", "breadcrumbHome"],
  parts: {
    root: { tag: "nav" },
    list: { tag: "ol" },
    item: { tag: "li" },
    link: { tag: "a" },
    page: { tag: "span" },
  },
});
