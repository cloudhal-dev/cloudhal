# Video

> A media-library video in a frame of a set shape: a native player with caption tracks, or a muted ambient loop.

Since catalog 1.2 · experimental · content · extended tier

## When to use

- To play a video from the media library.

Not for: YouTube or Vimeo → the embed block; a still image → Image.

Read with the topics: `motion`.

## Props

| Prop | Values | Description |
|---|---|---|
| `asset` | asset (required) | The video, as asset:<id>: an MP4 or WebM file stored in the media library. |
| `poster` | asset (required) | The still shown before it plays and with scripts off, as asset:<id> of an image. |
| `title` | text, ≤120 (required) | What the video is, for screen readers (the player's name), e.g. Launch film, two minutes. |
| `ratio` | 16:9\|4:3\|1:1\|9:16\|21:9 (required) | The frame's shape, so nothing moves while it loads: 16:9, 4:3, 1:1, 9:16 or 21:9. |
| `caption` | text, ≤300 | A visible caption under the video. |
| `captions` | list of { asset: asset (required); lang: text, ≤35 (required); kind: captions\|subtitles\|descriptions; label: text, ≤40 }, ≤8 | 0–8 WebVTT tracks a person uploaded: { asset, lang, kind captions\|subtitles\|descriptions, label }. A controls video needs kind captions in the page's language. |
| `playback` | controls\|ambient | controls (the default): a player the reader starts; ambient: a muted background loop with no controls, at most one per page. |

## Children

None: it is a leaf.

## Example

```json
{"id":"video","component":"Video","props":{"asset":"asset:ast_example02","poster":"asset:ast_example01","title":"Launch film","ratio":"16:9","captions":[{"asset":"asset:ast_example03","lang":"en","kind":"captions"}]}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `video` | `figure` |  |  |
| media | `video-media` | `video` |  |  |
| track | `video-track` | `track` |  |  |
| download | `video-download` | `a` |  |  |
| caption | `video-caption` | `figcaption` |  |  |

## Accessibility

A figure whose video is named by title. controls: the browser's own player, keyboard operable, with one track per caption (the page's language on by default). ambient: hidden from assistive technology, never with sound, stopped by the page's pause control and never started for readers who ask for reduced motion.

## Without JavaScript

controls: the native player with its captions works as is. ambient: the poster shows and the video does not start.

## Don't

- Video needs captions a person uploads; never write or invent a caption file
- Don't use Video for YouTube or Vimeo → the embed block
- Don't use ambient for a video with speech or information: it has no controls and no sound
