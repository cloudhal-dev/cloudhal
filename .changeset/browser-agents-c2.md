---
"@cloudhal/astro-renderer": minor
"@cloudhal/core-ts": patch
---

A read-only site search tool for the reader's browser agent (RFC-0056 phase C, `search_site`).

- **`agent-tools.1.js`.** A new first-party runtime module (built from `runtime-src/agent-tools.ts`, ≤ 1.5 KB gzipped). It does nothing unless `'modelContext' in document`. Then it registers `search_site` with `document.modelContext.registerTool(tool, { signal })`: same-origin only (no `exposedTo`), `readOnlyHint` and `untrustedContentHint`. The input is `query` (≤ 200 characters), `kind` (`page`, `article`, `term`, `author`) and `page` (1–50), checked by the module itself. It asks the page's locale's `search.json` on the same origin (no redirects followed) and answers `{ total, hits: [{ title, href, kind, snippet }] }`: plain-text snippets, 1,500 characters in all, and only same-origin links. A `429` answers `{ error: "busy", retryAfter }` from `Retry-After`; other failures answer `unavailable` or `invalid_input` and never throw.
- **Where it loads.** `KitLayout` draws `<script type="module" src="/_cloudhal/agent-tools.1.js" data-ch-agent-tools data-endpoint="…">` from the new `agentTools` layout prop, only on a published page whose site has `agents.webmcp` on (the same decision as `tools=(self)`) and whose search answers (the same test as the search form and the `SearchAction`). Never on previews or status pages. No inline script, no CSP change.
- **Registry.** The module is in the runtime-module lock, the registry and core-ts's `RUNTIME_MODULES` (the runtime golden gains `agent-tools` at the next release).
