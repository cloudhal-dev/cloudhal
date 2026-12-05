/**
 * Input primitives (RFC-0020 §2, RFC-0022 §2): local inputs; values stay in the reader's browser,
 * and a live surface's runtime writes them to the data they are bound to.
 */
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { fieldExtras, isBinding, json, model, str } from "../markup.ts";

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

export const selectHtml = defineRenderer(specOf("Select"), (node, ctx) => {
  const p = node.props;
  const options = Array.isArray(p.options) ? p.options.slice(0, 50).map(str) : [];
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><select${ctx.part("select", model(node))}>${options.map((o) => `<option value="${escapeHtml(o)}"${o === str(p.value) ? " selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></label>`;
});

/**
 * The shown value is hidden from assistive technology: it sits inside the label, and the range
 * input already announces its value, so the slider's name stays its label (#413 P0).
 */
export const sliderHtml = defineRenderer(specOf("Slider"), (node, ctx) => {
  const p = node.props;
  const n = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const out =
    node.live && isBinding(node.raw?.value)
      ? `<output${ctx.part("value", ` data-ch-text="${json(node.raw?.value)}" aria-hidden="true"`)}>${escapeHtml(str(p.value))}</output>`
      : `<output${ctx.part("value", ' aria-hidden="true"')}>${escapeHtml(str(p.value))}</output>`;
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><span${ctx.part("control")}><input type="range" min="${n(p.min, 0)}" max="${n(p.max, 100)}" step="${n(p.step, 1) || "any"}" value="${n(p.value, 0)}"${model(node)}>${out}</span></label>`;
});

export const numberFieldHtml = defineRenderer(specOf("NumberField"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const n = (v: unknown) => (Number.isFinite(Number(v)) && v !== "" ? ` ${String(Number(v))}` : "");
  const bound = (k: string) => (n(p[k]) ? ` ${k}="${n(p[k]).trim()}"` : "");
  const unit = str(p.unit);
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><span${ctx.part("wrap")}><input${ctx.part("input", ` type="number" inputmode="decimal" id="${id}"`)}${bound("min")}${bound("max")}${p.step === undefined ? ' step="any"' : bound("step")}${p.placeholder ? ` placeholder="${escapeHtml(str(p.placeholder))}"` : ""} value="${escapeHtml(str(p.value))}"${model(node)}${x.attrs}>${unit ? `<span${ctx.part("unit")}>${escapeHtml(unit)}</span>` : ""}</span>${x.help}</label>`;
});

export const textFieldHtml = defineRenderer(specOf("TextField"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const x = fieldExtras(node, ctx);
  const max = Number.isInteger(p.maxLength) ? Math.min(500, Number(p.maxLength)) : 500;
  return `<label${ctx.part("root")}><span${ctx.part("label")}>${escapeHtml(str(p.label))}</span><input${ctx.part("input", ` type="${p.kind === "email" ? "email" : "text"}" id="${id}" maxlength="${max}"`)}${p.placeholder ? ` placeholder="${escapeHtml(str(p.placeholder))}"` : ""} value="${escapeHtml(str(p.value))}"${model(node)}${x.attrs}>${x.help}</label>`;
});

export const checkboxHtml = defineRenderer(
  specOf("Checkbox"),
  (node, ctx) =>
    `<label${ctx.part("root")}><input${ctx.part("input", ` type="checkbox"${node.props.checked === true ? " checked" : ""}${model(node, "checked")}`)}><span>${escapeHtml(str(node.props.label))}</span></label>`,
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
        `<label${ctx.part("option", "", i)}><input${ctx.part("input", ` type="radio" name="${ctx.id}" value="${escapeHtml(str(o.value))}"${model(node)}${str(o.value) === str(p.value) ? " checked" : ""}`, i)}><span>${escapeHtml(str(o.label))}</span></label>`,
    )
    .join("");
  return `<fieldset${ctx.part("root", ` data-variant="${p.variant === "buttons" ? "buttons" : "list"}"${x.attrs}`)}><legend${ctx.part("label")}>${escapeHtml(str(p.label))}</legend><span${ctx.part("options")}>${radios}</span>${x.help}</fieldset>`;
});
