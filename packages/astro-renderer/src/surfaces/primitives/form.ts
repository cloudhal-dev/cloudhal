/**
 * RFC-0053 §1–§3 stage B (RFC-0057): a Form. A native form that posts to the site's own
 * `/__cloudhal/forms` (never anywhere else: there is no action prop), so it works without scripts.
 * Its fields draw their `name` (`node.form`, form mode); around them it draws
 * - the notes a post returns to, hidden until the URL names them: `#<id>-sent` (the
 *   `successMessage`), `#<id>-error` and `#<id>-busy` (kit words), shown by `:target`;
 * - `_form`, the ref a post names it by (`<node>:<surface>:<component>`, `node.formRef`), as the
 *   send button's name and value: the browser sends a submit button's value both when it is
 *   pressed and when the reader presses Enter in a field, so no hidden input is drawn
 *   (RFC-0053 §1: no primitive renders one);
 * - `website`, a trap field out of sight and reach (a filled one is answered and dropped). RFC-0056
 *   §2: it is drawn after the `<form>`, not in it, so it is not one of the form's controls and a
 *   browser agent filling them (or reading them as a tool's parameters) never sees it; `form.2.js`
 *   joins it (`data-ch-trap-for`) after the first trusted input in the form;
 * - the site's notice for the Form's purpose (`media.forms.notices`, RFC-0053 §7), the privacy
 *   link and the send button; a `newsletter` Form (RFC-0057 §8) draws the notice as the label of
 *   the platform's consent box (`_consent`, required, never ticked) and its sent note says to
 *   check the inbox for the confirmation link.
 * - RFC-0056 §3, while the page's Forms are tools (`media.forms.tools`): WebMCP's declarative
 *   attributes (`form-tool.ts`); the consent box then has no `name`, so it is never a tool
 *   parameter, and `form.2.js` sends `_consent` from it (`data-ch-consent`).
 * Until the site takes posts (`media.forms.on`) and the render knows its node, the fields are
 * disabled, and a preview says why. `form.2.js` (P7e, loaded by the surface wrapper) reads
 * `data-ch-form`, `data-ch-redirect` and, while the Form takes posts, its words: `data-ch-sending`,
 * `data-ch-missing` and `data-ch-invalid`, and on a site that proves posts with Turnstile the
 * widget's public site key, `data-ch-turnstile` (`media.forms.turnstile`, #514).
 */
import { isSitePath } from "@cloudhal/core-ts/blocks";
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { CHILDREN, str } from "../markup.ts";
import { formToolAttrs } from "./form-tool.ts";

/** Where every Form posts. */
export const FORMS_ENDPOINT = "/__cloudhal/forms";

export const formHtml = defineRenderer(specOf("Form"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const ref = node.formRef ?? "";
  const on = ref !== "" && ctx.media?.forms?.on === true;
  const turnstile = on ? (ctx.media?.forms?.turnstile ?? "") : "";
  const redirect = str(p.redirect);
  const privacy = str(p.privacyHref);
  const newsletter = str(p.purpose) === "newsletter";
  const note = (part: string, text: string) =>
    `<p${ctx.part(part, ` id="${id}-${part}" tabindex="-1" hidden`)}>${text}</p>`;
  const notes =
    note(
      "sent",
      `${escapeHtml(str(p.successMessage))}${newsletter ? ` ${ctx.t("formCheckInbox")}` : ""}`,
    ) +
    note("error", ctx.t("formError")) +
    note("busy", ctx.t("formBusy")) +
    (!on && ctx.media?.preview ? `<p${ctx.part("off")}>${ctx.t("formOff")}</p>` : "");
  const tool = formToolAttrs(node, ctx.media);
  const attrs = ` id="${id}" method="post" action="${FORMS_ENDPOINT}" accept-charset="utf-8"${ref ? ` data-ch-form="${escapeHtml(ref)}"` : ""}${isSitePath(redirect) ? ` data-ch-redirect="${escapeHtml(redirect)}"` : ""}${on ? ` data-ch-sending="${ctx.t("sending")}" data-ch-missing="${ctx.t("formFieldMissing")}" data-ch-invalid="${ctx.t("formFieldInvalid")}"` : ""}${turnstile ? ` data-ch-turnstile="${escapeHtml(turnstile)}"` : ""}${tool}`;
  const trap = `<div${ctx.part("trap", ' aria-hidden="true"')}><label>${ctx.t("formTrap")} <input type="text" name="website" value="" tabindex="-1" autocomplete="off" data-ch-trap-for="${id}"></label></div>`;
  // RFC-0053 §7: the site's notice for this purpose, then the privacy link, above the button.
  const notice = ctx.media?.forms?.notices?.[str(p.purpose)];
  const anchor = isSitePath(privacy)
    ? `<a href="${escapeHtml(privacy)}">${ctx.t("formPrivacy")}</a>`
    : "";
  const consent = newsletter
    ? `<label${ctx.part("consent")}><input type="checkbox"${tool ? "" : ' name="_consent"'} value="1" required data-ch-consent> <span>${notice ? escapeHtml(notice) : ctx.t("formConsent")}</span></label>`
    : "";
  const shown = newsletter ? undefined : notice;
  const link =
    shown || anchor
      ? `<p${ctx.part("privacy")}>${shown ? `${escapeHtml(shown)}${anchor ? " " : ""}` : ""}${anchor}</p>`
      : "";
  const send = ` type="submit"${ref ? ` name="_form" value="${escapeHtml(ref)}"` : ""}`;
  return `<form${ctx.part("root", attrs)}>${notes}<fieldset${ctx.part("fields", on ? "" : " disabled")}>${CHILDREN}${consent}${link}<button${ctx.part("submit", send)}>${escapeHtml(str(p.submitLabel))}</button></fieldset></form>${trap}`;
});
