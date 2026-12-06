---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

The `Form` primitive and form mode (RFC-0053 §1 stage B as amended by RFC-0057; catalog 1.2, experimental). Forms stay dark: they are drawn disabled until a later phase turns posts on.

- **`Form`.** It takes `purpose` (`contact`, `feedback`, `quote` or `rsvp`), `submitLabel`, `successMessage`, `privacyHref` and an optional `redirect`; both paths use the `path` format. Its children are the fields and their text.
- **Form mode.** A field inside a Form is in form mode:
  - Its `name` is required, unique within the Form, and drawn as the attribute.
  - It is written out, never bound or computed, and may start empty.
  - It has no `visible`, and nothing is ticked in advance.
- **What a Form may hold.** Only `Stack`, `Grid`, `Fieldset`, `Heading`, `Text` and 1–30 fields. Never a Button, Link, overlay or another Form.
- **Deny-list.** It scans every text of the Form and its fields, field names included. A hit is refused with reason `form_sensitive_text` and is never repaired.
- **Helpers.** `checkSurface` runs these checks. `formMembers` and `formModeIds` are exported. `isInteractive` no longer counts fields inside a Form, so a surface with only a Form loads no interaction runtime.
- **Markup.** A native `<form method="post" action="/__cloudhal/forms">` that works without scripts:
  - The ref it posts under (`<node>:<surface>:<component>`) is the send button's `_form` value, so no hidden input is drawn.
  - It draws a `website` trap field out of sight and a privacy link.
  - It draws the sent, error and busy notes, shown by `:target` when a post returns to `#<id>-sent`, `-error` or `-busy`.
  - Its fields are disabled until the site takes posts (`MediaContext.forms`); a preview says why.
- **Pages.** They pass their node id through `MediaContext.forms`. The footer region does not, so its Forms draw disabled.
- **Words.** New kit words `formError`, `formBusy`, `formOff`, `formPrivacy` and `formTrap`, in every language. These are AI drafts awaiting review.
- **CSS.** The platform CSS styles the Form by `data-slot`, so older theme copies gain these rules only.
