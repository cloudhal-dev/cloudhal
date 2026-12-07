/**
 * Input primitives (RFC-0020 §2, RFC-0022 §2): local inputs; values stay in the reader's browser,
 * and a live surface's runtime writes them to the data they are bound to.
 */
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { fieldExtras, formAttrs, isBinding, json, model, nameAttr, str } from "../markup.ts";

export const toggleHtml = defineRenderer(specOf("Toggle"), (node, ctx) => {
  const p = node.props;
  const options = Array.isArray(p.options) ? p.options.slice(0, 8).map(str) : [];
  const radios = options
    .map(
      (o, i) =>
        `<label${ctx.part("option", "", i)}><input${ctx.part("input", ` type="radio" name="${ctx.id}" value="${escapeHtml(o)}"${model(node)}${o === str(p.value) ? " checked" : ""}`, i)}><span>${escapeHtml(o)}</span></label>`,
    )
    .join("");
  // A label shows as a legend, as RadioGroup's does (the fieldset names the group). Without one
  // there is no name for a radiogroup role (ARIA requires one), so the radios stand on their own
  // (the group is then the outer element).
  if (!str(p.label)) return `<div${ctx.part("group")}>${radios}</div>`;
  return `<fieldset${ctx.part("root")}><legend${ctx.part("label")}>${escapeHtml(str(p.label))}</legend><div${ctx.part("group")}>${radios}</div></fieldset>`;
});

/**
 * Catalog 1.1's `placeholder` is a first `<option value="" disabled>`, selected while the value is
 * none of the options (the browser would otherwise show the first option as chosen).
 */
export const selectHtml = defineRenderer(specOf("Select"), (node, ctx) => {
  const p = node.props;
  const options = Array.isArray(p.options) ? p.options.slice(0, 50).map(str) : [];
  const placeholder = str(p.placeholder);
  const first = placeholder
    ? `<option${ctx.part("placeholder", ` value="" disabled${options.includes(str(p.value)) ? "" : " selected"}`)}>${escapeHtml(placeholder)}</option>`
    : "";
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><select${ctx.part("select", `${model(node)}${formAttrs(node, true, ctx.media)}`)}>${first}${options.map((o) => `<option value="${escapeHtml(o)}"${o === str(p.value) ? " selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></label>`;
});

/**
 * The shown value is hidden from assistive technology: it sits inside the label, and the range
 * input already announces its value, so the slider's name stays its label (#413 P0). Catalog 1.1's
 * `valueText` is the value in words: the input's `aria-valuetext`, and what the output shows. In a
 * live surface the output follows its binding (`valueText`'s, else `value`'s) through the
 * runtime; the `slider` module (`sliderNeedsModule`) moves an output that follows none with the
 * input, and keeps `aria-valuetext` equal to what the output shows.
 */
export const sliderHtml = defineRenderer(specOf("Slider"), (node, ctx) => {
  const p = node.props;
  const n = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const words = str(p.valueText);
  const follows = words ? node.raw?.valueText : node.raw?.value;
  const bound = node.live && isBinding(follows) ? ` data-ch-text="${json(follows)}"` : "";
  const out = `<output${ctx.part("value", `${bound} aria-hidden="true"`)}>${escapeHtml(words || str(p.value))}</output>`;
  const valueText = words ? ` aria-valuetext="${escapeHtml(words)}"` : "";
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><span${ctx.part("control")}><input type="range" min="${n(p.min, 0)}" max="${n(p.max, 100)}" step="${n(p.step, 1) || "any"}" value="${n(p.value, 0)}"${model(node)}${valueText}>${out}</span></label>`;
});

/**
 * Whether a surface's Slider needs the `slider` module: its shown value follows no binding (a
 * static value), or it says its value in words (`aria-valuetext` follows the output). A Slider
 * always makes its surface live (an input), so a bound value is kept in step by the runtime.
 */
export const sliderNeedsModule = (props: Readonly<Record<string, unknown>> | undefined): boolean =>
  props?.valueText !== undefined || !isBinding(props?.value);

export const numberFieldHtml = defineRenderer(specOf("NumberField"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const n = (v: unknown) => (Number.isFinite(Number(v)) && v !== "" ? ` ${String(Number(v))}` : "");
  const bound = (k: string) => (n(p[k]) ? ` ${k}="${n(p[k]).trim()}"` : "");
  const unit = str(p.unit);
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><span${ctx.part("wrap")}><input${ctx.part("input", ` type="number" inputmode="decimal" id="${id}"`)}${bound("min")}${bound("max")}${p.step === undefined ? ' step="any"' : bound("step")}${p.placeholder ? ` placeholder="${escapeHtml(str(p.placeholder))}"` : ""} value="${escapeHtml(str(p.value))}"${model(node)}${formAttrs(node, true, ctx.media)}${x.attrs}>${unit ? `<span${ctx.part("unit")}>${escapeHtml(unit)}</span>` : ""}</span>${x.help}${x.error}</label>`;
});

/** RFC-0053 §1: TextField's closed kinds, each its own input type (never password or hidden). */
const TEXT_KINDS = new Set(["email", "tel", "url"]);

export const textFieldHtml = defineRenderer(specOf("TextField"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const max = Number.isInteger(p.maxLength) ? Math.min(500, Number(p.maxLength)) : 500;
  const min = Number.isInteger(p.minLength)
    ? ` minlength="${Math.min(max, Number(p.minLength))}"`
    : "";
  const type = TEXT_KINDS.has(str(p.kind)) ? str(p.kind) : "text";
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><input${ctx.part("input", ` type="${type}" id="${id}"${min} maxlength="${max}"`)}${p.placeholder ? ` placeholder="${escapeHtml(str(p.placeholder))}"` : ""} value="${escapeHtml(str(p.value))}"${model(node)}${formAttrs(node, true, ctx.media)}${x.attrs}>${x.help}${x.error}</label>`;
});

export const checkboxHtml = defineRenderer(
  specOf("Checkbox"),
  (node, ctx) =>
    `<label${ctx.part("root")}><input${ctx.part("input", ` type="checkbox"${node.props.checked === true ? " checked" : ""}${model(node, "checked")}${formAttrs(node, false, ctx.media)}`)}><span>${escapeHtml(str(node.props.label))}</span></label>`,
);

export const radioGroupHtml = defineRenderer(specOf("RadioGroup"), (node, ctx) => {
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const options = (Array.isArray(p.options) ? p.options : [])
    .slice(0, 8)
    .filter((o): o is Record<string, unknown> => typeof o === "object" && o !== null);
  const radios = options
    .map(
      (o, i) =>
        `<label${ctx.part("option", "", i)}><input${ctx.part("input", ` type="radio"${nameAttr(node, ctx.media) || ` name="${ctx.id}"`} value="${escapeHtml(str(o.value))}"${model(node)}${str(o.value) === str(p.value) ? " checked" : ""}${formAttrs({ props: p }, false)}`, i)}><span>${escapeHtml(str(o.label))}</span></label>`,
    )
    .join("");
  return `<fieldset${ctx.part("root", ` data-variant="${p.variant === "buttons" ? "buttons" : "list"}"${x.attrs}`)}><legend${ctx.part("label")}>${escapeHtml(str(p.label))}</legend><span${ctx.part("options")}>${radios}</span>${x.help}</fieldset>`;
});

/**
 * RFC-0055 §8: a native checkbox with `role="switch"` inside its label. The input is named by the
 * label part alone (`aria-labelledby`), so the help line describes it rather than joining its name.
 * The thumb is drawn by CSS on the input and follows `:checked` (a state the browser owns).
 */
export const switchHtml = defineRenderer(specOf("Switch"), (node, ctx) => {
  const { id } = ctx;
  const x = fieldExtras(node, ctx);
  const on = node.props.checked === true ? " checked" : "";
  return `<label${ctx.part("root")}><input${ctx.part("control", ` type="checkbox" id="${id}" aria-labelledby="${id}-label"${on}${model(node, "checked")}${formAttrs(node, false, ctx.media)}${x.attrs}`)}><span${ctx.part("label", ` id="${id}-label"`)}>${escapeHtml(str(node.props.label))}</span>${x.help}</label>`;
});
