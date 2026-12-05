# Dialog

> A modal dialog with a title, opened by a Button with onClick open and closed by its close button or Escape.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To show short optional detail over the page, from a Button.
- To show terms, a video or filters the reader asks for.

Not for: content people read or link to → its own page (Link); a side panel → Drawer.

Read with the topics: `overlays`.

## Props

| Prop | Values | Description |
|---|---|---|
| `title` | text, ≤120 (required) | The dialog's heading; it names the dialog for screen readers. |
| `description` | text, ≤300 | One sentence under the title saying what the dialog is for; screen readers read it when it opens. |
| `size` | s\|m\|l | How wide it opens: s, m or l. |
| `dismiss` | any\|closerequest\|explicit | What closes it besides its close button: any (Escape or a click outside); closerequest or explicit (Escape only). |
| `fallbackHref` | url, ≤2048 | A page with the same content: the opener becomes a link to it, so readers without JavaScript still get there. |

## Children

Any components.

## Example

```json
{"id":"dialog","component":"Dialog","props":{"title":"Pricing details","size":"m"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `dialog` | `dialog` |  | :open |
| head | `dialog-head` | `header` |  |  |
| title | `dialog-title` | `h2` |  |  |
| close | `dialog-close` | `button` |  |  |
| description | `dialog-description` | `p` |  |  |
| body | `dialog-body` | `div` |  |  |

## Accessibility

A native modal <dialog> (APG dialog) opened by the Button's Invoker Command, labelled by its h2 title and described by `description`; focus moves in and returns to the Button, Escape always closes it, and the close button is named. The overlay module fills Invoker Commands and closedby in older browsers and keeps aria-expanded on the Button.

## Without JavaScript

Browsers with Invoker Commands open it without scripts; older ones cannot. With fallbackHref the opener is a real link to that page instead.

## Don't

- Don't open it on load, on a timer or on leaving
- Don't hide content that matters in it without a fallbackHref page
