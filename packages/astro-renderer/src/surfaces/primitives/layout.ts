/** Layout primitives (RFC-0020 §2): stacks, rows, grids, bands, cards, tabs and disclosures. */
import { escapeHtml, safeHref } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import {
  ALIGN,
  ambientOf,
  anchor,
  attr,
  CHILDREN,
  type PrimitiveNode,
  paint,
  SPACE,
  str,
} from "../markup.ts";

export const stackHtml = defineRenderer(
  specOf("Stack"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("gap", p.gap, SPACE)}${attr("align", p.align, ALIGN)}>${CHILDREN}</div>`,
);

export const rowHtml = defineRenderer(
  specOf("Row"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("gap", p.gap, SPACE)}${attr("align", p.align, ALIGN)}${attr("justify", p.justify, ["start", "center", "end", "between"])}${p.wrap === false ? ' data-wrap="no"' : ""}>${CHILDREN}</div>`,
);

export const gridHtml = defineRenderer(
  specOf("Grid"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("cols", p.columns, ["1", "2", "3", "4", "5", "6"])}${attr("gap", p.gap, SPACE)}>${CHILDREN}</div>`,
);

export const columnsHtml = defineRenderer(
  specOf("Columns"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("ratio", p.ratio, ["1-1", "2-1", "1-2", "1-1-1", "1-2-1"])}${attr("gap", p.gap, SPACE)}>${CHILDREN}</div>`,
);

export const bandHtml = defineRenderer(specOf("Band"), ({ props: p }, ctx) => {
  const ambient = ambientOf(p, false, ctx.part("ambient"));
  return `<div${ctx.part("root")}${anchor(p.anchor)}${paint(p)}${ambient.attrs}${attr("width", p.width, ["narrow", "wide", "full"])}${attr("spacing", p.spacing, SPACE)}>${ambient.canvas}<div${ctx.part("inner")}>${CHILDREN}</div></div>`;
});

/** A link when `href` is set (the `a` keeps the root's class and slot). */
export const cardHtml = defineRenderer(specOf("Card"), ({ props: p }, ctx) => {
  const href = typeof p.href === "string" ? safeHref(p.href) : undefined;
  return href
    ? `<a${ctx.part("root", ` href="${escapeHtml(href)}"`)}${paint(p)}${ambientOf(p, true).attrs}>${CHILDREN}</a>`
    : `<div${ctx.part("root")}${paint(p)}${ambientOf(p, true).attrs}>${CHILDREN}</div>`;
});

export const spacerHtml = defineRenderer(
  specOf("Spacer"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("size", p.size, SPACE)} aria-hidden="true"></div>`,
);

/** Catalog 1.1: a decorative divider is no separator to assistive technology (`role="none"`). */
export const dividerHtml = defineRenderer(
  specOf("Divider"),
  ({ props: p }, ctx) => `<hr${ctx.part("root", p.decorative === true ? ' role="none"' : "")}>`,
);

/**
 * Panels the platform CSS can switch between in markup 1; past this every panel shows (#413 P0).
 * Markup 2 has no cap: the `tabs` module switches any number.
 */
export const TAB_PANELS_MAX = 24;

/** A tab panel's HTML id: the TabPanel's own (`primitiveHtml`'s), which its tab controls. */
const panelId = (scope: string, child: PrimitiveNode["children"][number]) =>
  escapeHtml(`${scope}-${child.id}`);

/**
 * Markup 1, no JavaScript: one radio per panel; the theme's CSS shows the checked one's panel.
 * Markup 2 (RFC-0052 §6): a tablist of buttons, each controlling its panel, the first selected; the
 * `tabs` module (loaded by the surface wrapper) binds it and drops `data-ch-pending`.
 */
export const tabsHtml = defineRenderer(specOf("Tabs"), (node, ctx) => {
  const { id } = ctx;
  const panels = node.children.filter((c) => c.component === "TabPanel");
  if (ctx.markup === 2) {
    const tabs = panels
      .map((c, i) => {
        const p = panelId(ctx.scope, c);
        return `<button${ctx.part("tab", ` id="${p}-tab" aria-controls="${p}"`, i)}>${escapeHtml(str(c.props.label))}</button>`;
      })
      .join("");
    return `<div${ctx.part("root")}><div${ctx.part("list", " data-ch-pending")}>${tabs}</div>${CHILDREN}</div>`;
  }
  const radios = panels
    .map(
      (c, i) =>
        `<input${ctx.part("radio", ` type="radio" name="${id}" id="${id}-${i}"${i === 0 ? " checked" : ""}`, i)}><label${ctx.part("tab", ` for="${id}-${i}"`, i)}>${escapeHtml(str(c.props.label))}</label>`,
    )
    .join("");
  const overflow = panels.length > TAB_PANELS_MAX ? " data-overflow" : "";
  return `<div${ctx.part("root", ` data-count="${panels.length}"${overflow}`)}>${radios}<div${ctx.part("panels")}>${CHILDREN}</div></div>`;
});

/**
 * Markup 1: a labelled group the theme's CSS shows. Markup 2: a tabpanel labelled by its tab, the
 * first selected and the others `hidden="until-found"` (find-in-page and `#fragment` links reveal
 * them through the module), with its label shown above it only without scripting.
 */
export const tabPanelHtml = defineRenderer(specOf("TabPanel"), ({ props: p }, ctx) => {
  const label = escapeHtml(str(p.label));
  return ctx.markup === 2
    ? `<div${ctx.part("root", ` id="${ctx.id}" aria-labelledby="${ctx.id}-tab"`)}><p${ctx.part("label")}>${label}</p>${CHILDREN}</div>`
    : `<div${ctx.part("root", ` aria-label="${label}"`)}>${CHILDREN}</div>`;
});

export const accordionHtml = defineRenderer(
  specOf("Accordion"),
  (_node, ctx) => `<div${ctx.part("root", ` data-group="${ctx.id}"`)}>${CHILDREN}</div>`,
);

/**
 * Catalog 1.1: in an exclusive Accordion (`node.group`) every `<details>` carries the Accordion's
 * scoped id as its `name`, so opening one closes the others (the browser's own exclusive
 * accordion; without support all stay independent, as before).
 */
export const disclosureHtml = defineRenderer(specOf("Disclosure"), (node, ctx) => {
  const p = node.props;
  const name = node.group ? ` name="${escapeHtml(`${ctx.scope}-${node.group}`)}"` : "";
  return `<details${ctx.part("root", `${name}${p.open === true ? " open" : ""}`)}><summary${ctx.part("summary")}>${escapeHtml(str(p.summary))}</summary><div${ctx.part("body")}>${CHILDREN}</div></details>`;
});
