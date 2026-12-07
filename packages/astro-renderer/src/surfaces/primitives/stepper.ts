/**
 * RFC-0053 §1 stage C (P8d): a Form's steps. The Fieldset children are drawn as they are, one
 * under the other, so without scripts every step shows and the Form posts as usual. Around them
 * the list of steps (named by each Fieldset's label, the first `aria-current="step"`), the status
 * line and Back/Next are drawn `hidden`: the `stepper` module (loaded by the surface wrapper)
 * shows them, then one step at a time. The status line's words go to the module as a template
 * (`data-ch-status`, with `{n}` and `{total}` left in), in the reader's language.
 */
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { CHILDREN, str } from "../markup.ts";

export const stepperHtml = defineRenderer(specOf("Stepper"), (node, ctx) => {
  const steps = node.children
    .map((c, i) => {
      const current = i === 0 ? ' data-current aria-current="step"' : "";
      return `<li${ctx.part("step", current, i)}>${escapeHtml(str(c.props.label))}</li>`;
    })
    .join("");
  const name = str(node.props.label) ? escapeHtml(str(node.props.label)) : ctx.t("stepperSteps");
  const status = ctx.t("stepperStatus", { n: "{n}", total: "{total}" });
  const nav =
    `<div${ctx.part("nav", " hidden")}>` +
    `<button${ctx.part("back", ' type="button"')}>${ctx.t("stepperBack")}</button>` +
    `<button${ctx.part("next", ' type="button"')}>${ctx.t("stepperNext")}</button></div>`;
  return (
    `<div${ctx.part("root", ` data-ch-stepper data-ch-status="${status}"`)}>` +
    `<ol${ctx.part("steps", ` aria-label="${name}" hidden`)}>${steps}</ol>` +
    `<p${ctx.part("status", " hidden")}></p>` +
    `<div${ctx.part("content")}>${CHILDREN}</div>${nav}</div>`
  );
});
