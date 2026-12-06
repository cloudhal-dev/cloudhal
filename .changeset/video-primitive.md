---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

Catalog 1.2's Video, experimental (RFC-0055 P5f-b). It plays files from the media library only; a third-party video stays the `embed` block.
- Props: `asset` (the video), `poster` (an image), `title`, `ratio` (16:9, 4:3, 1:1, 9:16, 21:9), `caption`, `captions` (0–8 `{ asset, lang, kind, label }`) and `playback` (`controls`, the default, or `ambient`).
- `controls` draws `figure[data-slot=video] > video[controls][preload=none][playsinline][poster][aria-label]`, with one `<track>` per caption file. The first captions track in the page's language is `default`, and each track is labelled in the page's language through `Intl.DisplayNames` unless a person wrote a label. For a browser that plays no video, the player holds a download link (kit string `videoDownload`, 20 languages; the 19 non-English drafts await review). It works with scripts off.
- `ambient` is `muted loop playsinline preload=none aria-hidden`, with no `autoplay` attribute. The motion module, now `/_cloudhal/motion.6.js` (`motion.1`–`5` serve the same code), plays it only at `standard` motion or above, when the reader has not asked for reduced motion, without Save-Data, while the page is not paused and the tab is visible. The page's pause control stops it, and with scripts off the poster shows. A page holds one ambient video at most.
- The page and entry writers refuse a `controls` video without a captions track in the node's language with `invalid_surface` and `needsPerson: captions_missing`. Only what a write adds or changes is checked, carry-over writers included. Repair never invents a caption file.
- A Video's files are asset references: counted in `asset_refs`, refused when unknown or newly retired, and checked for their kind. The video must be a video, the poster an image, each track a WebVTT file, all in the site's blob store; anything else is `invalid_asset`.
- Old theme copies gain the new `data-slot` CSS only.
