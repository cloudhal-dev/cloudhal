---
"@cloudhal/mcp-server": patch
---

`render_page` brings its tab to the front with focus emulation (#249). A tab that opened behind another one (the browser's own first page, or another render in the same browser) ran as a hidden page. Chrome throttles a hidden page's frames, so a `Scrolly` kept its first step at every scroll position, and a full-page render could run out of its 20 s. Each render tab is now focused and in front before the page loads.
