# Avatar

> A person's photo or server-chosen initials, with their name and role when asked.

Since catalog 1.2 · experimental · content · extended tier

## When to use

- To show a person's photo or initials by their name.

Not for: a logo or any other picture → Image.

## Props

| Prop | Values | Description |
|---|---|---|
| `name` | text, ≤80 (required) | The person's name: the picture's text alternative, the initials' source and, with showName, the visible name. |
| `asset` | asset | A photo from the media library (asset:<id>); cropped square around its focal point. |
| `size` | s\|m\|l\|xl | The picture's size; m when left out. |
| `shape` | circle\|rounded | circle (the default) or rounded square. |
| `showName` | true\|false | Shows the name (and detail) beside the picture, which then is decorative. |
| `detail` | text, ≤80 | A role shown under the name, such as Head of design; with showName only. |

## Children

None: it is a leaf.

## Example

```json
{"id":"avatar","component":"Avatar","props":{"name":"Ada Lovelace","detail":"Founder","showName":true,"size":"l"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `avatar` | `span` |  |  |
| image | `avatar-image` | `img` |  |  |
| fallback | `avatar-fallback` | `span` |  |  |
| name | `avatar-name` | `span` |  |  |
| detail | `avatar-detail` | `span` |  |  |

## Accessibility

With showName the picture is decorative (empty alt, hidden initials); without it the image's alt, or the initials' role=img label, is the name.

## Without JavaScript

Complete: the photo or the initials are chosen on the server; no error handler swaps them.

## Don't

- Don't use it for logos or product pictures → Image
