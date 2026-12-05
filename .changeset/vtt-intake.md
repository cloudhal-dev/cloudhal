---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/mcp-server": patch
"@cloudhal/astro-renderer": patch
---

WebVTT caption files are accepted uploads (RFC-0055 P5f, the intake ahead of the Video primitive).
- `text/vtt`: kind `document`, `.vtt`, at most 1 MB, served inline as UTF-8. Sniffed from the `WEBVTT` signature after an optional BOM.
- The whole file is checked in both upload paths, including the streamed `PUT`, where a refused file's stored object is deleted. It must be UTF-8 without NUL, have a signature line, and contain at least one well-formed cue timing. Cue text may only use WebVTT's cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang`, timestamps). No `STYLE` block is allowed, because its CSS could fetch from elsewhere.
- Anything else is refused with the new `caption_invalid` code (422), naming at most five lines to fix. Every scan is linear (hard rule 13; 100k-character adversarial tests).
- Caption files follow RFC-0004's rule for documents: a person approves them before they are published.
- Site previews keep the preview token on `track[src]`, as they do for `video[src]` and `video[poster]`.
- Studio accepts `.vtt` in the media library and explains `caption_invalid` in 20 languages; the 19 non-English drafts await review.
