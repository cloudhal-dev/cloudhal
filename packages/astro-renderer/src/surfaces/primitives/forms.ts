/**
 * RFC-0053 §1 stage A: TextArea, DateField and Fieldset. The two fields are native controls
 * inside their label, with the field helper's help and error (`fieldExtras`); a live surface's
 * runtime writes what the reader types or picks to the bound path, as it does for TextField.
 */
import { isDay } from "@cloudhal/core-ts/blocks";
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { CHILDREN, fieldExtras, model, str } from "../markup.ts";

const int = (v: unknown, lo: number, hi: number, d: number) =>
  Number.isInteger(v) ? Math.min(hi, Math.max(lo, Number(v))) : d;

/**
 * A browser drops one line break right after `<textarea>`, so one is always written there and a
 * value that starts with a line break keeps it.
 */
export const textAreaHtml = defineRenderer(specOf("TextArea"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const attrs = ` id="${id}" rows="${int(p.rows, 2, 12, 4)}" maxlength="${int(p.maxLength, 1, 5000, 5000)}"`;
  const hint = p.placeholder ? ` placeholder="${escapeHtml(str(p.placeholder))}"` : "";
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><textarea${ctx.part("input", attrs)}${hint}${model(node)}${x.attrs}>\n${escapeHtml(str(p.value))}</textarea>${x.help}${x.error}</label>`;
});

/** Only a real `YYYY-MM-DD` day reaches the markup, as `value`, `min` or `max`. */
export const dateFieldHtml = defineRenderer(specOf("DateField"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const at = (k: string) => {
    const v = str(p[k]);
    return isDay(v) ? ` ${k}="${v}"` : "";
  };
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><input${ctx.part("input", ` type="date" id="${id}"`)}${at("min")}${at("max")} value="${isDay(str(p.value)) ? str(p.value) : ""}"${model(node)}${x.attrs}>${x.help}${x.error}</label>`;
});

/** The legend names the group; help, under it, describes it. */
export const fieldsetHtml = defineRenderer(specOf("Fieldset"), (node, ctx) => {
  const { id } = ctx;
  const help = str(node.props.help);
  const described = help ? ` aria-describedby="${id}-help"` : "";
  return `<fieldset${ctx.part("root", described)}><legend${ctx.part("label")}>${escapeHtml(str(node.props.label))}</legend>${help ? `<span${ctx.part("help", ` id="${id}-help"`)}>${escapeHtml(help)}</span>` : ""}<div${ctx.part("content")}>${CHILDREN}</div></fieldset>`;
});
