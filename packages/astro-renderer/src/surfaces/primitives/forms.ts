/**
 * RFC-0053 §1 stage A: TextArea, DateField, CheckboxGroup and Fieldset. The fields are native
 * controls with the field helper's help and error (`fieldExtras`); a live surface's runtime writes
 * what the reader types, picks or ticks to the bound path, as it does for TextField.
 */
import { isDay } from "@cloudhal/core-ts/blocks";
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { CHILDREN, fieldExtras, formAttrs, model, nameAttr, str } from "../markup.ts";

const isObj = (o: unknown): o is Record<string, unknown> => typeof o === "object" && o !== null;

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
  const max = int(p.maxLength, 1, 5000, 5000);
  const min = Number.isInteger(p.minLength) ? ` minlength="${int(p.minLength, 1, max, 1)}"` : "";
  const attrs = ` id="${id}" rows="${int(p.rows, 2, 12, 4)}"${min} maxlength="${max}"`;
  const hint = p.placeholder ? ` placeholder="${escapeHtml(str(p.placeholder))}"` : "";
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><textarea${ctx.part("input", attrs)}${hint}${model(node)}${formAttrs(node, true, ctx.media)}${x.attrs}>\n${escapeHtml(str(p.value))}</textarea>${x.help}${x.error}</label>`;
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
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><input${ctx.part("input", ` type="date" id="${id}"`)}${at("min")}${at("max")} value="${isDay(str(p.value)) ? str(p.value) : ""}"${model(node)}${formAttrs(node, true, ctx.media)}${x.attrs}>${x.help}${x.error}</label>`;
});

/**
 * One native checkbox per option in a fieldset named by its legend. In a live surface each box
 * carries `data-ch-many` (the group's `maxItems`, 0 for none): the runtime ticks the boxes whose
 * value is in the bound list, writes the ticked values in the options' order, and disables the
 * unticked boxes once `maxItems` are ticked. The server draws the same from the data. Its
 * `required` (at least one box) draws nothing in local mode: the native attribute on each box would
 * ask for every one; stage B's Form checks it.
 */
export const checkboxGroupHtml = defineRenderer(specOf("CheckboxGroup"), (node, ctx) => {
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const options = (Array.isArray(p.options) ? p.options : []).slice(0, 12).filter(isObj);
  const chosen = new Set(Array.isArray(p.value) ? p.value.map(str) : []);
  const max = int(p.maxItems, 0, 12, 0);
  const full = max > 0 && options.filter((o) => chosen.has(str(o.value))).length >= max;
  const bound = model(node);
  const many = bound ? ` data-ch-many="${max}"` : "";
  const boxes = options
    .map((o, i) => {
      const on = chosen.has(str(o.value));
      const state = `${on ? " checked" : ""}${full && !on ? " disabled" : ""}`;
      return `<label${ctx.part("option", "", i)}><input${ctx.part("input", ` type="checkbox"${nameAttr(node, ctx.media)} value="${escapeHtml(str(o.value))}"${state}${bound}${many}`, i)}><span>${escapeHtml(str(o.label))}</span></label>`;
    })
    .join("");
  return `<fieldset${ctx.part("root", x.attrs)}><legend${ctx.part("label")}>${escapeHtml(str(p.label))}</legend><span${ctx.part("options")}>${boxes}</span>${x.help}${x.error}</fieldset>`;
});

/** The legend names the group; help, under it, describes it. */
export const fieldsetHtml = defineRenderer(specOf("Fieldset"), (node, ctx) => {
  const { id } = ctx;
  const help = str(node.props.help);
  const described = help ? ` aria-describedby="${id}-help"` : "";
  return `<fieldset${ctx.part("root", described)}><legend${ctx.part("label")}>${escapeHtml(str(node.props.label))}</legend>${help ? `<span${ctx.part("help", ` id="${id}-help"`)}>${escapeHtml(help)}</span>` : ""}<div${ctx.part("content")}>${CHILDREN}</div></fieldset>`;
});
