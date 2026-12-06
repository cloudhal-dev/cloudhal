---
"@cloudhal/astro-renderer": minor
"@cloudhal/mcp-server": minor
"@cloudhal/comments": patch
---

Browser-agent readiness on sites (RFC-0056 phase A, ADR-0058).
- Every visitor HTML response, preview and status page now sends `Permissions-Policy: tools=()` (`csp.ts`'s `TOOLS_POLICY`, `withToolsPolicy`, `addToolsPolicy`), added to a policy a route already set rather than sent twice; static builds write it into `_headers`. No page offers WebMCP tools yet; browsers without WebMCP skip the feature with a console warning.
- The comment and report forms' `website` honeypot moves out of the `<form>` into a sibling (`data-hp-for`), still `aria-hidden` and out of the tab order. The comments module joins it to its form (`form` attribute) after the first trusted input event there, so a plain post or a browser agent filling the form's named controls never carries it. A post without it is treated as before; a filled one is still dropped.
- The kit head links the locale's `llms.txt` (`<link rel="alternate" type="text/plain">`, `HeadMeta.llms`) only when kit mode serves it, and the home page's WebSite JSON-LD gains a `SearchAction` (`/search?q={search_term_string}`) only when site search answers.
- `render_page` gains the `agent` check group (`RENDER_CHECK_GROUPS`, each such check marked `group: "agent"`): `agent-name` (links, buttons and widgets without an accessible name), `agent-autocomplete` (values outside HTML's autofill grammar), `agent-occluded` (a control covered at its centre point), `agent-cls` (layout shift above 0.1 before the page settled) and `agent-tool-form` (a `<form toolname>` with a bad or duplicate name, no `tooldescription`, fields without `toolparamdescription`, text over Chrome's budgets, or `toolautosubmit` on a form that asks for personal data or consent). They are warnings; the Chrome tier runs them on the gallery as failures.
