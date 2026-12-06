/**
 * English `forms.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): what a reader
 * Form collects, wherever a publish carrying one asks a person to approve it (RFC-0053 §6, P7f-3):
 * the publish dialog and the Approvals page. Loaded by the component that shows it.
 */
export const messages = {
  forms: {
    /** Above the list of Forms a publish adds or changes. */
    title:
      "{count, plural, one {This publish adds or changes a reader form} other {This publish adds or changes # reader forms}}",
    /** Under the title: who may publish it and where readers' answers go. */
    description:
      "Only someone who may approve forms can publish it. Readers' answers go to the destinations in Settings › Forms, and Cloudhal keeps no copy.",
    /** One Form: its purpose, then `fields`, a list of `kind`, e.g. "email, phone and 2 text fields". */
    collects:
      "{purpose, select, contact {The contact form collects {fields}.} feedback {The feedback form collects {fields}.} quote {The quote request form collects {fields}.} rsvp {The RSVP form collects {fields}.} other {The form collects {fields}.}}",
    /** A Form whose purpose this Studio does not know yet; `fields` as in `collects`. */
    collectsAny: "The form collects {fields}.",
    /** One kind of field with its count; the number only from two up ("email address", "2 text fields"). */
    kind: "{kind, select, email {{count, plural, one {email address} other {# email addresses}}} phone {{count, plural, one {phone number} other {# phone numbers}}} link {{count, plural, one {web address} other {# web addresses}}} text {{count, plural, one {text field} other {# text fields}}} longText {{count, plural, one {message box} other {# message boxes}}} number {{count, plural, one {number} other {# numbers}}} date {{count, plural, one {date} other {# dates}}} choice {{count, plural, one {choice} other {# choices}}} choices {{count, plural, one {checkbox list} other {# checkbox lists}}} yesNo {{count, plural, one {checkbox} other {# checkboxes}}} field {{count, plural, one {field} other {# fields}}} other {{count, plural, one {field} other {# fields}}}}",
  },
} as const;
