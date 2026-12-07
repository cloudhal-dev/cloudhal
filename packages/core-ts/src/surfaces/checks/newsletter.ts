/**
 * RFC-0057 §8 (stage C, P8c): a `newsletter` Form is a signup the reader confirms by email. The
 * site mails the confirmation link to the Form's one email field and draws the consent box itself
 * (labelled with the notice), and the link carries the whole sealed answer, so the Form stays
 * small: exactly one required `TextField` of kind `email`, at most four fields, no `TextArea`.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { isObj } from "../shared.ts";

/** At most this many fields in a newsletter Form (the confirmation link carries every answer). */
export const MAX_NEWSLETTER_FIELDS = 4;

/** A field of a Form with where it sits in the surface. */
export interface FormField {
  readonly c: SurfaceComponent;
  readonly at: string;
}

const isEmail = (c: SurfaceComponent) =>
  c.component === "TextField" && isObj(c.props) && c.props.kind === "email";

/** The newsletter rules for one Form (`at` is the Form's own path); nothing for other purposes. */
export function checkNewsletter(
  form: SurfaceComponent,
  at: string,
  fields: readonly FormField[],
  issues: PropsIssue[],
): void {
  if (!isObj(form.props) || form.props.purpose !== "newsletter") return;
  const emails = fields.filter((f) => isEmail(f.c));
  if (emails.length !== 1)
    issues.push({
      path: `${at}/children`,
      message: `a newsletter Form has exactly one TextField of kind "email", where the confirmation link is mailed (this one has ${emails.length})`,
    });
  for (const f of emails)
    if (!isObj(f.c.props) || f.c.props.required !== true)
      issues.push({
        path: `${f.at}/props/required`,
        message: "a newsletter Form's email field is required: set required to true",
      });
  if (fields.length > MAX_NEWSLETTER_FIELDS)
    issues.push({
      path: `${at}/children`,
      message: `a newsletter Form holds at most ${MAX_NEWSLETTER_FIELDS} fields (this one has ${fields.length}): the confirmation link carries every answer`,
    });
  for (const f of fields)
    if (f.c.component === "TextArea")
      issues.push({
        path: `${f.at}/component`,
        message: "a newsletter Form has no TextArea: ask for a name or a topic, not a message",
      });
}
