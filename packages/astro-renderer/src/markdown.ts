import type { Asset, ContentEntry } from "@cloudhal/core-contracts";
import { type BlockRegistry, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import { type DirectiveToken, directiveExtension } from "@cloudhal/core-ts/body-blocks";
import { checkDirective, directiveProps } from "@cloudhal/core-ts/directives";
import { ASSET_HREF, mediaPath } from "@cloudhal/core-ts/media";
import { trimChar } from "@cloudhal/core-ts/names";
import {
  directiveDrop,
  fenceDrop,
  migrateDirective,
  parseSurfaceFence,
} from "@cloudhal/core-ts/surfaces";
import { Marked } from "marked";
import { builtInBlockHtml, isBuiltInBlock, missingBlockHtml } from "./block-html.ts";
import { dropHtml, dropWhere } from "./drops.ts";
import { kitWord } from "./kit-words.ts";
import {
  assetAlt,
  assetCaption,
  downloadMeta,
  imageAttributes,
  imgHtml,
  isAttachment,
  type MediaContext,
} from "./media.ts";
import { previewMediaSrc, previewOptions, shownAssetUrl } from "./preview-media.ts";
import { safeHref, safeSrc } from "./safe-urls.ts";
import { sanitizeHtml } from "./sanitize.ts";
import { renderSurface } from "./surfaces.ts";
import { htmlText, leadingHeading, stripTags } from "./text-scan.ts";

export type { MediaContext } from "./media.ts";

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export { safeHref, safeSrc };

/** The context of the markdown being rendered right now (`renderMarkdown` is synchronous). */
let current: MediaContext | undefined;
/** Heading ids already given out in the document being rendered (nested renders share them). */
let headingIds: Map<string, number> | undefined;
/** While true (`renderInlineMarkdown`), images render as their text. */
let inlineOnly = false;
/** The footnotes of the document being rendered: definitions by id (rendered), refs in order. */
let footnotes: { defs: Map<string, string>; order: string[] } | undefined;
const FN_REF = (id: string) => `\uE000fn:${id}\uE000`;
/** RFC-0051 §4: directives by name and surface fences counted so far, for drop ids. */
let counts: { directives: Map<string, number>; fences: number } | undefined;
const renderCounts = () => {
  if (!counts) counts = { directives: new Map(), fences: 0 };
  return counts;
};
const nth = (name: string) => {
  const c = renderCounts();
  const n = (c.directives.get(name) ?? 0) + 1;
  c.directives.set(name, n);
  return n;
};

const TURKISH: Record<string, string> = { ı: "i", İ: "i", ş: "s", Ş: "s", ğ: "g", Ğ: "g" };
/**
 * Ids our own markup uses (comments, forms) or may use: a heading that would take one gets `h-`
 * in front, so content can never shadow an element Cloudhal's scripts look up by id.
 */
const RESERVED_ID = /^(?:comment|cloudhal|ch-)/;

/**
 * A heading's anchor (RFC-0018 §3): ASCII slug of its text, unique in the document. Text without
 * Latin letters or digits falls back to `section`; repeats get `-2`, `-3`, ….
 */
export function headingSlug(text: string, taken?: Map<string, number>): string {
  const dashed = text
    .replace(/[ıİşŞğĞ]/g, (c) => TURKISH[c] ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-");
  const base = trimChar(trimChar(dashed, "-").slice(0, 64), "-") || "section";
  const slug = RESERVED_ID.test(base) || /^\d/.test(base) ? `h-${base}` : base;
  if (!taken) return slug;
  const seen = taken.get(slug) ?? 0;
  taken.set(slug, seen + 1);
  return seen === 0 ? slug : `${slug}-${seen + 1}`;
}

/**
 * `asset:<id>` (exactly; RFC-0004 §7.6 rule 1) resolved against the render's assets. Anything else
 * under the scheme, an unknown id or no context resolves to nothing and renders like an unsafe URL.
 */
function resolveAsset(href: string): Asset | undefined {
  const m = ASSET_HREF.exec(href.trim());
  if (!m) return undefined;
  const asset = current?.assets?.get(m[1] as string);
  if (!asset) current?.onMiss?.(m[1] as string);
  return asset;
}

function localeOf(): { locale: string; defaultLocale: string } {
  const defaultLocale = current?.defaultLocale ?? current?.locale ?? "en";
  return { locale: current?.locale ?? defaultLocale, defaultLocale };
}

/** A download link: the URL comes from validated parts only, the label is the markdown's (§7.6). */
function assetLink(asset: Asset, labelHtml: string, title?: string | null): string {
  const href = shownAssetUrl(asset, current);
  const download = isAttachment(asset) ? " download" : "";
  const link = `<a href="${escapeHtml(href)}" type="${escapeHtml(asset.mediaType)}"${download}${title ? ` title="${escapeHtml(title)}"` : ""}>${labelHtml}</a>`;
  return asset.kind === "document" || asset.kind === "data" || asset.kind === "other"
    ? `${link} ${downloadMeta(asset)}`
    : link;
}

function assetEmbed(asset: Asset, text: string, title?: string | null): string {
  const { locale, defaultLocale } = localeOf();
  const alt = assetAlt(asset, text, locale, defaultLocale);
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  switch (asset.kind) {
    case "image":
      return imgHtml(
        imageAttributes(
          asset,
          { alt: text },
          {
            locale,
            defaultLocale,
            transform: current?.transform ?? "none",
            ...(current?.budget ? { budget: current.budget } : {}),
            sizes: "(min-width: 48rem) 48rem, 100vw",
            ...previewOptions(current),
          },
        ),
        titleAttr,
      );
    case "video":
    case "audio": {
      const src = escapeHtml(shownAssetUrl(asset, current));
      const fallback = assetLink(asset, escapeHtml(alt || asset.slug));
      return `<${asset.kind} controls preload="metadata" src="${src}"${alt ? ` aria-label="${escapeHtml(alt)}"` : ""}${titleAttr}>${fallback}</${asset.kind}>`;
    }
    default:
      return assetLink(asset, escapeHtml(text || asset.slug), title);
  }
}

/**
 * Markdown is written by agents as well as people, so it is rendered as data, not markup: raw
 * HTML is escaped (no script/iframe/event handlers can reach the published site) and links and
 * images only keep safe URL schemes. `asset:<id>` links and images resolve to the site's media.
 */
const md = new Marked({ gfm: true, async: false });
const builtInTypes = createBlockRegistry();

/** A theme's blocks in the body being rendered right now (`renderBodyParts`). */
let themed: { registry: BlockRegistry; names: ReadonlySet<string>; slots: BlockSlot[] } | undefined;

/** A body slot holding a ```surface fence (RFC-0020 §5); not a block type name (those are kebab). */
export const SURFACE_SLOT = "@surface";

/** Where a theme component goes in a body's HTML (`renderBodyParts`); escaped text never matches. */
const SLOT = (i: number) => `<!--ch-block-slot:${i}-->`;
const SLOT_RE = /<!--ch-block-slot:(\d+)-->/;

md.use({
  // Body directives (RFC-0015 §5): a built-in block renders like its component section; a
  // container's inner markdown goes through this same renderer. A type the theme renders with its
  // own component becomes a slot (`renderBodyParts`). Unknown types and props that do not fit are
  // drops (RFC-0051 §4): a labelled placeholder in previews, a reason-only marker on the site.
  extensions: [
    {
      // Footnotes (GFM): `[^id]` refers, `[^id]: text` defines (continued by indented lines).
      name: "footnoteDef",
      level: "block",
      start: (src: string) => src.match(/^\[\^[\w-]{1,40}\]:/m)?.index,
      tokenizer(src: string) {
        const m = /^\[\^([\w-]{1,40})\]:[ \t]+([^\n]*(?:\n(?: {2,}|\t)[^\n]*)*)(?:\n+|$)/.exec(src);
        if (!m) return undefined;
        const text = (m[2] ?? "").replace(/\n(?: {2,}|\t)/g, " ");
        return { type: "footnoteDef", raw: m[0], id: m[1], tokens: this.lexer.inlineTokens(text) };
      },
      renderer(token) {
        const t = token as unknown as { id: string; tokens: never[] };
        if (footnotes && !footnotes.defs.has(t.id))
          footnotes.defs.set(t.id, this.parser.parseInline(t.tokens));
        return "";
      },
    },
    {
      name: "footnoteRef",
      level: "inline",
      start: (src: string) => src.indexOf("[^"),
      tokenizer(src: string) {
        const m = /^\[\^([\w-]{1,40})\](?!:)/.exec(src);
        return m ? { type: "footnoteRef", raw: m[0], id: m[1] } : undefined;
      },
      renderer(token) {
        const id = (token as unknown as { id: string }).id;
        if (!footnotes || inlineOnly) return escapeHtml(`[^${id}]`);
        if (!footnotes.order.includes(id)) footnotes.order.push(id);
        return FN_REF(id);
      },
    },
    {
      ...directiveExtension,
      renderer(token) {
        const { tokens } = token as DirectiveToken;
        const stored = (token as DirectiveToken).directive;
        // RFC-0051 §5: read in today's catalog.
        const directive = migrateDirective(stored);
        const registry = themed?.registry ?? current?.blocks ?? builtInTypes;
        const issues = checkDirective(registry, directive);
        const ctx = current;
        const valid = issues !== undefined && issues.length === 0;
        const n = nth(stored.name);
        const props = directiveProps(registry.get(directive.name), directive.attrs);
        const contentHtml = directive.content !== undefined ? this.parser.parse(tokens) : undefined;
        if (valid && themed?.names.has(directive.name)) {
          themed.slots.push({
            type: directive.name,
            props,
            ...(directive.content !== undefined ? { content: directive.content } : {}),
            ...(contentHtml !== undefined ? { contentHtml } : {}),
          });
          return SLOT(themed.slots.length - 1);
        }
        const html =
          valid && isBuiltInBlock(directive.name)
            ? builtInBlockHtml(directive.name, props, {
                markdown: (source) => renderMarkdown(source, ctx),
                ...(contentHtml !== undefined ? { contentHtml } : {}),
              })
            : "";
        const attrs = `data-block-type="${escapeHtml(directive.name)}"`;
        if (html) return `<div class="ch-block" ${attrs}>${html}</div>`;
        if (!valid) {
          const where = dropWhere(ctx, "body");
          const dropped = directiveDrop(stored, registry, { where, n });
          return dropped ? dropHtml(dropped, ctx) : "";
        }
        if (!ctx?.preview) return "";
        return missingBlockHtml("div", attrs, directive.name, "shown by the theme on the site");
      },
    },
  ],
  renderer: {
    // Bodies carry no HTML (it is never trusted). A block of it (`<div>…</div>`, `<details>`)
    // loses its tags and keeps its words, so a reader never sees markup as text; inline `<…>` is
    // shown as typed (it is as often words in brackets as a tag).
    html({ text, block }) {
      if (inlineOnly || !block) return escapeHtml(text);
      const words = text
        .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
        .replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
        .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
        .replace(/[ \t]+/g, " ");
      return words.trim() ? escapeHtml(words) : "";
    },
    // RFC-0020 §5: a ```surface fence is generative UI. With the theme's components it becomes a
    // slot `Body.astro` fills with `Surface.astro`; otherwise Cloudhal's own markup. Any other
    // fence is ordinary code.
    code({ text, lang }) {
      const info = /^surface(?:\s+(.*))?$/s.exec(lang ?? "");
      if (!info) return false;
      const fence = parseSurfaceFence(info[1] ?? "", text.split("\n"));
      // RFC-0051 §4: a fence whose info or lines do not parse is a drop as a whole (what parsed
      // still draws, its own drops in place): a placeholder in previews, a marker on the site.
      const c = renderCounts();
      const whole = fenceDrop(fence, dropWhere(current, "body"), ++c.fences);
      const before = whole ? dropHtml(whole, current) : "";
      if (themed) {
        themed.slots.push({ type: SURFACE_SLOT, props: { surface: fence.section } });
        return before + SLOT(themed.slots.length - 1);
      }
      return (
        before +
        renderSurface(fence.section, {
          ...(current ? { media: current } : {}),
          ...(current?.preview ? { preview: true } : {}),
          where: dropWhere(current, "body"),
        })
      );
    },
    // h2–h6 get ids for a table of contents and deep links; the h1 is the article's own title.
    heading({ tokens, depth }) {
      const inner = this.parser.parseInline(tokens);
      if (depth === 1) return `<h1>${inner}</h1>\n`;
      const id = headingSlug(htmlText(inner), headingIds);
      return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (/^\s*asset:/i.test(href)) {
        const asset = resolveAsset(href);
        return asset ? assetLink(asset, label, title) : label;
      }
      const safe = safeHref(href);
      if (!safe) return label;
      return `<a href="${escapeHtml(previewMediaSrc(safe, current))}"${title ? ` title="${escapeHtml(title)}"` : ""}>${label}</a>`;
    },
    image({ href, title, text }) {
      if (inlineOnly) return escapeHtml(text);
      if (/^\s*asset:/i.test(href)) {
        const asset = resolveAsset(href);
        return asset ? assetEmbed(asset, text, title) : escapeHtml(text);
      }
      const safe = safeSrc(href);
      if (!safe) return escapeHtml(text);
      return `<img src="${escapeHtml(previewMediaSrc(safe, current))}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ""} loading="lazy">`;
    },
  },
});

/**
 * Renders markdown safely. With `ctx.assets`, `asset:<id>` references become images, players and
 * download links (RFC-0004 §7.6); without it they degrade to their text, like any unsafe URL.
 */
export function renderMarkdown(source: string, ctx?: MediaContext): string {
  const previous = current;
  const outer = headingIds === undefined;
  current = ctx;
  if (outer) {
    headingIds = new Map();
    footnotes = { defs: new Map(), order: [] };
    counts = { directives: new Map(), fences: 0 };
  }
  try {
    const html = md.parse(source) as string;
    return outer ? withFootnotes(html, ctx?.locale) : html;
  } finally {
    current = previous;
    if (outer) {
      headingIds = undefined;
      footnotes = undefined;
      counts = undefined;
    }
  }
}

/**
 * Numbers the footnote references in order of first use and lists their definitions at the end,
 * each with a link back; a reference without a definition stays as written.
 */
function withFootnotes(html: string, locale = "en"): string {
  const fn = footnotes;
  if (!fn || !html.includes("\uE000fn:")) return html;
  const used = fn.order.filter((id) => fn.defs.has(id));
  const out = html.replace(/\uE000fn:([\w-]{1,40})\uE000/g, (_, id: string) => {
    const n = used.indexOf(id) + 1;
    return n === 0
      ? escapeHtml(`[^${id}]`)
      : `<sup class="ch-fnref"><a href="#ch-fn-${id}" id="ch-fnref-${id}" aria-describedby="ch-footnotes-label">${n}</a></sup>`;
  });
  if (used.length === 0) return out;
  const items = used
    .map(
      (id) =>
        `<li id="ch-fn-${id}">${fn.defs.get(id)} <a href="#ch-fnref-${id}" class="ch-fnback" aria-label="${escapeHtml(kitWord(locale, "footnoteBack"))}">↩</a></li>`,
    )
    .join("");
  return `${out}<section class="ch-footnotes"><h2 class="sr-only" id="ch-footnotes-label">${escapeHtml(kitWord(locale, "footnotes"))}</h2><ol>${items}</ol></section>`;
}

/**
 * Inline markdown, for short notes such as corrections (RFC-0019 §2): emphasis, code and safe
 * links; images become their text, and nothing block-level is produced.
 */
export function renderInlineMarkdown(source: string): string {
  const previous = inlineOnly;
  inlineOnly = true;
  try {
    return md.parseInline(source) as string;
  } finally {
    inlineOnly = previous;
  }
}

/** Markdown as plain text (meta descriptions): rendered safely, then tags dropped and entities decoded. */
export function markdownText(source: string): string {
  return htmlText(renderMarkdown(source));
}

/** Inline markdown as plain text: inline tags go without leaving gaps ("**537**," → "537,"). */
export function inlineMarkdownText(source: string): string {
  return htmlText(stripTags(renderInlineMarkdown(source), ""));
}

export { htmlText };

/**
 * `markdown` bodies are rendered as data; `html` bodies go through the allowlist sanitizer
 * (RFC-0012): any writer can store them — agent keys over REST, `cloudhal push`, every role — so
 * pages, previews, feeds and static builds never publish them as stored. Neither resolves
 * `asset:` inside HTML (RFC-0004 §2.3).
 */
export function renderBody(
  body: { format: "markdown" | "html"; value: string },
  ctx?: MediaContext,
): string {
  return body.format === "markdown" ? renderMarkdown(body.value, ctx) : sanitizeHtml(body.value);
}

/** A theme block in a body (RFC-0015 §5): its type, props and, for a container, its text. */
export interface BlockSlot {
  type: string;
  props: Record<string, unknown>;
  /** A container's inner markdown. */
  content?: string;
  /** The same, rendered by the safe renderer. */
  contentHtml?: string;
}

/** A body as HTML runs and the theme blocks between them, in order. */
export type BodyPart = { html: string } | { slot: BlockSlot };

/**
 * A body for a theme that renders some block types with its own components (`Body.astro`): the
 * HTML is cut where each such block goes. `registry` holds the theme's types (validation);
 * `components` names the types the theme renders. Without any, it is `renderBody` in one part.
 */
export function renderBodyParts(
  body: { format: "markdown" | "html"; value: string },
  ctx: MediaContext | undefined,
  blocks: { registry: BlockRegistry; components: ReadonlySet<string> } | undefined,
): BodyPart[] {
  if (
    body.format !== "markdown" ||
    !blocks ||
    (!body.value.includes("::") && !body.value.includes("surface"))
  )
    return [{ html: renderBody(body, ctx) }];
  const previous = themed;
  const slots: BlockSlot[] = [];
  themed = { registry: blocks.registry, names: blocks.components, slots };
  let html: string;
  try {
    html = renderMarkdown(body.value, ctx);
  } finally {
    themed = previous;
  }
  const parts: BodyPart[] = [];
  const pieces = html.split(SLOT_RE);
  pieces.forEach((piece, i) => {
    if (i % 2 === 0) {
      if (piece) parts.push({ html: piece });
    } else {
      const slot = slots[Number(piece)];
      if (slot) parts.push({ slot });
    }
  });
  return parts;
}

/**
 * The cover image above the body: eager (it is the largest image above the fold), safe src only.
 * With its asset known, it gets the asset's size, alt fallback, placeholder, `srcset` when
 * transforming, and a caption with the credit (RFC-0004 §7.5, §7.7).
 */
function coverFigure(image: ContentEntry["coverImage"], ctx?: MediaContext): string {
  if (!image) return "";
  const asset = image.assetId ? ctx?.assets?.get(image.assetId) : undefined;
  if (asset) {
    const defaultLocale = ctx?.defaultLocale ?? ctx?.locale ?? "en";
    const locale = ctx?.locale ?? defaultLocale;
    const attrs = imageAttributes(asset, image, {
      locale,
      defaultLocale,
      transform: ctx?.transform ?? "none",
      ...(ctx?.budget ? { budget: ctx.budget } : {}),
      sizes: "(min-width: 48rem) 48rem, 100vw",
      priority: true,
      ...previewOptions(ctx),
    });
    const caption = assetCaption(asset, locale, defaultLocale);
    return `<figure class="ch-cover">${imgHtml(attrs)}${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""}</figure>`;
  }
  const safe = safeSrc(image.src);
  if (!safe) return "";
  const src = previewMediaSrc(safe, ctx);
  const size =
    image.width && image.height ? ` width="${image.width}" height="${image.height}"` : "";
  return `<figure class="ch-cover"><img src="${escapeHtml(src)}" alt="${escapeHtml(image.alt)}"${size} fetchpriority="high" decoding="async"></figure>`;
}

/** An article's pieces: the body to render (a leading H1 repeating the title dropped) and the HTML around it. */
export function entryArticleParts(
  entry: Pick<
    ContentEntry,
    "id" | "title" | "summary" | "body" | "publishedAt" | "createdAt" | "coverImage"
  >,
  locale = "en",
  ctx?: MediaContext,
): { body: ContentEntry["body"]; header: string; cover: string; media: MediaContext } {
  let body = entry.body;
  if (body.format === "markdown") {
    const h1 = leadingHeading(body.value);
    if (h1 && h1.text.trim().toLowerCase() === entry.title.trim().toLowerCase())
      body = { ...body, value: body.value.slice(h1.length) };
  }
  const when = entry.publishedAt ?? undefined;
  const date = when
    ? `<time datetime="${escapeHtml(when)}">${escapeHtml(new Date(when).toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric" }))}</time>`
    : "";
  const summary = entry.summary ? `<p class="ch-summary">${escapeHtml(entry.summary)}</p>` : "";
  const media: MediaContext = { locale, ...ctx };
  return {
    body,
    header: `<header class="ch-article-header"><h1>${escapeHtml(entry.title)}</h1>${summary}${date}</header>`,
    cover: coverFigure(entry.coverImage, media),
    media,
  };
}

/**
 * An article: a header (title, summary, publication date) followed by the body. A leading `# H1`
 * that repeats the title is dropped so authors may write it either way. Themes with their own
 * block components use `EntryArticle.astro`, which has the same markup.
 */
export function renderEntryArticle(
  entry: Pick<
    ContentEntry,
    "id" | "title" | "summary" | "body" | "publishedAt" | "createdAt" | "coverImage"
  >,
  locale = "en",
  ctx?: MediaContext,
): string {
  const { body, header, cover, media } = entryArticleParts(entry, locale, ctx);
  return `<article class="ch-article" data-entry-id="${escapeHtml(entry.id)}">${header}${cover}<div class="ch-richtext">${renderBody(body, media)}</div></article>`;
}

/** The media path of an asset (re-exported for themes). */
export { mediaPath };
