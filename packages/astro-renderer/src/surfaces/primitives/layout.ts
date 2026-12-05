/** Layout primitives (RFC-0020 §2): stacks, rows, grids, bands, cards, tabs and disclosures. */
import { escapeHtml, safeHref } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { ALIGN, ambientOf, anchor, attr, CHILDREN, paint, SPACE, str } from "../markup.ts";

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

export const dividerHtml = defineRenderer(
  specOf("Divider"),
  (_node, ctx) => `<hr${ctx.part("root")}>`,
);

/** Panels the platform CSS can switch between; past this every panel shows (#413 P0). */
export const TAB_PANELS_MAX = 24;

/** No JavaScript: one radio per panel; the theme's CSS shows the checked one's panel. */
export const tabsHtml = defineRenderer(specOf("Tabs"), (node, ctx) => {
  const { id } = ctx;
  const panels = node.children.filter((c) => c.component === "TabPanel");
  const radios = panels
    .map(
      (c, i) =>
        `<input${ctx.part("radio", ` type="radio" name="${id}" id="${id}-${i}"${i === 0 ? " checked" : ""}`, i)}><label${ctx.part("tab", ` for="${id}-${i}"`, i)}>${escapeHtml(str(c.props.label))}</label>`,
    )
    .join("");
  const overflow = panels.length > TAB_PANELS_MAX ? " data-overflow" : "";
  return `<div${ctx.part("root", ` data-count="${panels.length}"${overflow}`)}>${radios}<div${ctx.part("panels")}>${CHILDREN}</div></div>`;
});

export const tabPanelHtml = defineRenderer(
  specOf("TabPanel"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root", ` aria-label="${escapeHtml(str(p.label))}"`)}>${CHILDREN}</div>`,
);

export const accordionHtml = defineRenderer(
  specOf("Accordion"),
  (_node, ctx) => `<div${ctx.part("root", ` data-group="${ctx.id}"`)}>${CHILDREN}</div>`,
);

export const disclosureHtml = defineRenderer(
  specOf("Disclosure"),
  ({ props: p }, ctx) =>
    `<details${ctx.part("root", p.open === true ? " open" : "")}><summary${ctx.part("summary")}>${escapeHtml(str(p.summary))}</summary><div${ctx.part("body")}>${CHILDREN}</div></details>`,
);
