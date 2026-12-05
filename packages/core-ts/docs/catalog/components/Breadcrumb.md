# Breadcrumb

> The page's place in the site, Home first, the same trail search engines read.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To show where this page sits in the site.

Not for: the site's menus → the chrome (set_chrome); links between pages of a list → Pagination.

## Props

| Prop | Values | Description |
|---|---|---|
| `items` | list of { label: text, ≤60 (required); href: path, ≤2048 (required) }, ≤5 | The steps between Home and this page, in order; each a label and a path on this site such as /docs. Left out, the trail follows the site's pages. |
| `separator` | chevron\|slash | The mark between steps: chevron (›, mirrored right to left) or slash (/); chevron when left out. |

## Children

None: it is a leaf.

## Example

```json
{"id":"breadcrumb","component":"Breadcrumb","props":{"items":[{"label":"Docs","href":"/docs"}],"separator":"chevron"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `breadcrumb` | `nav` |  |  |
| list | `breadcrumb-list` | `ol` |  |  |
| item | `breadcrumb-item` | `li` |  |  |
| link | `breadcrumb-link` | `a` |  |  |
| page | `breadcrumb-page` | `span` |  |  |

## Accessibility

A nav landmark named "Breadcrumb" in the page's language over an ordered list; the last step is this page, plain text with aria-current=page. Separators are CSS, never read out.

## Without JavaScript

Plain links; nothing else exists.

## Don't

- Don't add a second Breadcrumb to a page
- Don't link outside the site: steps are site paths such as /docs
- Don't use it in an entry body: articles get their trail from the theme
