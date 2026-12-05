# Button

> A call to action: a link styled as a button, or an action on the surface's data.

Since catalog 1.0 · stable · content · core tier

## When to use

- To lead the reader to the next step.
- To run an action on the surface's data.
- To open a dialog or a drawer.

Not for: a link inside text → Link; picking one of a few options → Toggle or RadioGroup.

Read with the topics: `icons`, `overlays`, `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤60 (required) | The button's text and its name for screen readers; say what happens (Start free trial). |
| `href` | url, ≤2048 | Where it goes: https, mailto, tel, a /site-path or a #anchor. |
| `variant` | primary\|secondary\|ghost | primary (the default, the main action), secondary, or ghost (the least weight). |
| `icon` | icon | An icon of the set, by name, shown with the text; decorative, screen readers skip it. |
| `iconPosition` | start\|end | Which side of the label the icon goes: start (the default) or end. |
| `onClick` | { action: set\|toggle\|increment\|reset\|navigate\|copy\|share\|scrollTo\|append\|open\|close (required); path: text; value: text, ≤500; by: number -1000000..1000000; href: url, ≤2048; anchor: text; target: text } | An action instead of a link: set, toggle, increment, append, copy, share, open or close an overlay, … |

## Children

None: it is a leaf.

## Example

```json
{"id":"button","component":"Button","props":{"label":"Get started","href":"/start","variant":"primary"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `button` | `a` |  | data-pending |
| icon | `button-icon` | `svg` |  |  |

## Accessibility

An a for href (or a Dialog's fallback page), else a button type=button, named by its label; the icon is aria-hidden.

## Without JavaScript

href buttons are plain links and overlay openers are native HTML; onClick data actions need the runtime and do nothing.

## Don't

- Don't leave out both href and onClick: the button is not drawn.
- Don't use more than one primary Button per section.
- Don't fake a choice with Buttons; use Toggle or RadioGroup.
