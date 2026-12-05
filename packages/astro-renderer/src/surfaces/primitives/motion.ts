/** Motion primitives (RFC-0024 §3, 24c): marquees, counters, scroll stories and progress. */
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { attr, CHILDREN, isBinding, SPACE, str, text } from "../markup.ts";

/** RFC-0024 24c: a row the motion module sets moving (a still, wrapping row until then). */
export const marqueeHtml = defineRenderer(
  specOf("Marquee"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("speed", p.speed, ["slow", "normal", "fast"])}${attr("direction", p.direction, ["start", "end"])}${p.pauseOnHover === false ? "" : " data-hover-pause"}${attr("gap", p.gap, SPACE)}><div${ctx.part("track")}>${CHILDREN}</div></div>`,
);

/** RFC-0024 24c: the final number is in the page; the motion module counts up to it once. */
export const counterHtml = defineRenderer(specOf("Counter"), (node, ctx) => {
  const p = node.props;
  const bound = node.live && isBinding(node.raw?.value);
  const to = Number(p.value);
  const decimals = Number.isInteger(p.decimals)
    ? Math.min(3, Math.max(0, p.decimals as number))
    : 0;
  const shown = Number.isFinite(to)
    ? new Intl.NumberFormat(ctx.media?.locale ?? "en", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(to)
    : "";
  const from = Number.isFinite(Number(p.from)) ? Number(p.from) : 0;
  const prefix = escapeHtml(str(p.prefix));
  const suffix = escapeHtml(str(p.suffix));
  const value = bound
    ? text(node, "value")
    : // The final number twice in one grid cell: a hidden copy holds the width while the
      // other counts (no layout shift, whatever the font's digits and separators).
      `<span class="sr-only">${escapeHtml(shown)}</span><span${ctx.part("num", ' aria-hidden="true"')}><span${ctx.part("hold")}>${escapeHtml(shown)}</span><span${ctx.part("live")}${Number.isFinite(to) ? ` data-ch-count="${to}" data-ch-from="${from}" data-ch-decimals="${decimals}"` : ""}${attr("ch-speed", p.duration, ["fast", "normal", "slow"])}>${escapeHtml(shown)}</span></span>`;
  return `<div${ctx.part("root")}><span${ctx.part("value")}>${prefix}${value}${suffix}</span>${p.label ? `<span${ctx.part("label")}>${text(node, "label")}</span>` : ""}</div>`;
});

/** RFC-0024 §3: scroll storytelling; the motion module writes the step being read to `step`. */
export const scrollyHtml = defineRenderer(specOf("Scrolly"), (node, ctx) => {
  const p = node.props;
  const bound = node.raw?.step as { path?: unknown } | undefined;
  const step = bound && typeof bound === "object" ? str(bound.path) : "";
  return `<div${ctx.part("root")}${attr("side", p.side, ["start", "end"])}${attr("ratio", p.ratio, ["1-1", "2-1", "1-2"])}${/^\/[^\s"<>]{0,199}$/.test(step) ? ` data-ch-step-path="${escapeHtml(step)}"` : ""}>${CHILDREN}</div>`;
});

export const stepHtml = defineRenderer(
  specOf("Step"),
  (_node, ctx) => `<div${ctx.part("root")}>${CHILDREN}</div>`,
);

export const scrollProgressHtml = defineRenderer(
  specOf("ScrollProgress"),
  ({ props: p }, ctx) =>
    `<div${ctx.part("root")}${attr("placement", p.placement ?? "page", ["page", "section"])}${attr("tone", p.tone, ["brand", "accent", "neutral"])} aria-hidden="true"><span${ctx.part("bar")}></span></div>`,
);
