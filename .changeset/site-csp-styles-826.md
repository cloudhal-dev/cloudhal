---
"@cloudhal/astro-renderer": minor
"@cloudhal/core-ts": patch
---

#826: kit-mode sites no longer allow inline `<style>` elements. Kit mode is a project with `cloudhal({ kit })`.

The site policy (`SITE_CSP`) changes from `style-src 'self' 'unsafe-inline'` to `style-src 'self'; style-src-attr 'unsafe-inline'`. `style=` attributes are still allowed.

- **Design settings move to a file.** The site's design settings are served as `/_cloudhal/theme.<hash>.css`, from a route kit mode injects. `KitLayout` links this file instead of drawing an inline `<style>`. The file is immutable under its own name. A name from before a settings change still returns the current CSS, which is not cached. Previews get their draft settings: the Site Worker carries the preview token on the link.
- **Comment CSS moves to `platform.css`.** The comment section's functional rules (outcome notes, honeypot, live region) are now in `platform.css`. Before, they were an inline `<style>`. Old theme copies get the same rules from `platform.css` as before, so they look the same.
- **Astro inlines no stylesheets in kit mode.** It builds with `inlineStylesheets: "never"`.
- **Theme hooks lose `<style>` elements.** A theme's `head` or `bodyEnd` hook has its `<style>` elements left out, with a warning, as inline scripts already were.
- **Inline styles are still allowed in these places:**
  - projects outside kit mode, whose own layouts may still inline the design settings (the Site Worker and a static build's `_headers`);
  - a theme's status page document;
  - `cloudhal dev`'s report-only policy, because Vite serves stylesheets as `<style>`.

In kit mode, Astro's `transition:*` directives and `client:*` islands emit inline style or script, which the site CSP blocks. Use `@view-transition` and `view-transition-name` in CSS instead.

URL checks now share one rule. The interaction runtime's navigate action checks its URL with the same steps as the renderer's `safeHref`. That code ships as `surface.16.js`, and older names still serve it. The chrome's `safeHref` (`./kit-layout`) uses the same check, returning `#` where it refuses. It now refuses a protocol-relative `/\host` and accepts phone links and relative URLs.

`@cloudhal/core-ts`: `RUNTIME_MODULES` lists `surface.16.js`, with `surface.15.js` as an alias.
