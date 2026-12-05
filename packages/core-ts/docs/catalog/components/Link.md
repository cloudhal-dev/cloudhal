# Link

> A plain text link.

Since catalog 1.0 · stable · content · core tier

## When to use

- To link to another page in a plain style.

Not for: the main call to action → Button; a whole card as a link → Card href; site navigation → set_chrome.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤120 (required) | The link text and its name for screen readers; say where it goes, never 'click here'. |
| `href` | url, ≤2048 (required) | Where it goes: https, mailto, tel, a /site-path or a #anchor. |

## Children

None: it is a leaf.

## Example

```json
{"id":"link","component":"Link","props":{"label":"Read the guide","href":"/guide"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `link` | `a` |  |  |

## Accessibility

An a element named by its label; a missing or unsafe href renders nothing.

## Without JavaScript

Fully static.

## Don't

- Don't build site navigation from Links in a surface; menus are chrome (set_chrome).
