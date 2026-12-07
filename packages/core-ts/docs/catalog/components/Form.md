# Form

> A native form that posts the reader's answers to the site, which delivers them to the owner's chosen places and keeps nothing.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To let readers send a message, a question or a quote request.
- To collect RSVPs or feedback from readers.
- To let readers sign up for a newsletter, confirmed by email.

Not for: a calculator or filter that stays in the browser → its fields without a Form.

Read with the topics: `forms`.

## Props

| Prop | Values | Description |
|---|---|---|
| `purpose` | contact\|feedback\|quote\|rsvp\|newsletter (required) | What the answers are for: contact, feedback, quote (a price request), rsvp or newsletter (a signup the reader confirms by email); it picks the notice readers see. |
| `submitLabel` | text, ≤40 (required) | The send button's words, a verb for what happens (e.g. Send message, Ask for a quote). |
| `successMessage` | text, ≤300 (required) | What the reader reads once the answers are sent (e.g. Thanks, we answer within two days). |
| `privacyHref` | path, ≤2048 (required) | The site's page that says what happens to the answers, as a path (e.g. /privacy). |
| `redirect` | path, ≤2048 | A page of this site to open once the answers are sent, instead of the success message (e.g. /thanks). |

## Children

Any components.

## Example

```json
{"id":"form","component":"Form","props":{"purpose":"contact","submitLabel":"Send message","successMessage":"Thanks, we answer within two days.","privacyHref":"/privacy"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `form` | `form` |  |  |
| sent | `form-sent` | `p` | status |  |
| error | `form-error` | `p` | alert |  |
| busy | `form-busy` | `p` | alert |  |
| off | `form-off` | `p` |  |  |
| fields | `form-fields` | `fieldset` |  |  |
| trap | `form-trap` | `div` |  |  |
| privacy | `form-privacy` | `p` |  |  |
| consent | `form-consent` | `label` |  |  |
| submit | `form-submit` | `button` |  |  |

## Accessibility

A native form element; fields keep their labels, required and autocomplete, the send button is a native submit button, and the note a post returns to is a status (sent) or an alert (not sent). Where the site turns browser agents on (agents.webmcp), it is also a WebMCP tool a reader's agent can fill, named by its first Heading and described field by field by help or label, and the reader still sends it.

## Without JavaScript

Works without scripts: the browser posts the form and the site answers with the page at its sent or error note.

## Don't

- Don't put a Button, Link, overlay or another Form inside a Form: it draws its own send button
- Don't bind a field inside a Form ({path}): write its first value; the answer is sent, not kept in the data
- Don't ask for passwords, card or bank details, ID numbers or sign-in codes: such a Form is refused
- Don't draw a consent box in a newsletter Form: the site draws it from the notice; give it one required email field and at most four fields
