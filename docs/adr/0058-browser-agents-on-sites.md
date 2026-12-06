# ADR-0058: Browser agents on sites: plain HTML first, consent stays the person's, `tools=()` where no tools

- Status: Accepted
- Date: 2026-12-06 (decided by Halil). RFC-0056 was accepted on 2026-12-06, scoped to visitor sites, with every open question's recommended answer. Lands with rollout phase A.
- Related:
  - RFC-0056; RFC-0053 / ADR-0057 (reader forms, the honeypot and consent rules they follow), RFC-0052 / ADR-0054 (`PartSpec.attrs`, the runtime-module pipeline), RFC-0021 (`render_page`), RFC-0007 (comments, proof of work), RFC-0006 (analytics, crawler classes).
  - ADR-0004 and ADR-0011: agents that *edit* a site keep using the policy-guarded MCP server; this ADR does not change them.
- Sources:
  - The WebMCP draft CG report and explainers: https://webmachinelearning.github.io/webmcp/ · https://github.com/webmachinelearning/webmcp (`declarative-api-explainer.md`).
  - Chrome: https://developer.chrome.com/docs/ai/webmcp · https://developer.chrome.com/docs/ai/webmcp/declarative-api · https://developer.chrome.com/docs/ai/webmcp/secure-tools.
  - Chromium's `permissions_policy_features.json5` (the `tools` feature, behind the `WebMCP` flag, default `self`) and `permissions_policy_parser.cc` (an unknown or trial-gated feature is a console warning, not an error), read 2026-12-06.
  - Lighthouse's `agentic-browsing` audits: https://github.com/GoogleChrome/lighthouse (`core/audits/agentic/*`).

## Context

Readers hand their browsers to agents (Gemini in Chrome, Claude in Chrome, Edge's agent mode). Those agents read the accessibility tree, fill forms and click for the person. Chrome and Edge are trialling WebMCP, which lets a page describe its own actions as tools; its API has moved twice in 2026 and its declarative form attributes live in an explainer, not the spec. Cloudhal sites had no rule for any of this: the comment honeypot sat inside the form an agent fills, no check read a page the way an agent does, and nothing said which pages may offer tools.

## Decision

1. **Visitor sites only.** The sites Cloudhal builds gain readiness for their readers' agents. Studio and the admin API are out of scope and unchanged until their own RFC (deferred 2026-12-06: a browser agent in a signed-in owner's Studio acts as that person).
2. **Plain HTML first.** Every feature is an attribute, a header or a file that a browser without WebMCP ignores; no page needs WebMCP to work. Only stable surface is used (`'modelContext' in document`), tracked in one module.
3. **Consent is never a tool parameter.** The platform-drawn consent box has no `name`, so no declarative mapping can offer it; a post without the person's consent is refused as today.
4. **`toolautosubmit` is platform-decided**, never an agent-authored prop, and only on forms with no personal-data field, no consent box and no `redirect` (today none of RFC-0053's purposes).
5. **Tools are same-origin and read-only.** `exposedTo` is never set; the only imperative tool planned is `search_site`; writes from a visitor's browser are forms, with the browser's review step.
6. **`Permissions-Policy: tools=()` wherever no tools are offered.** Every visitor HTML response sends it until a site turns `agents.webmcp` on (phase B, `tools=(self)` on its visitor pages); previews, status pages and embeds always send `tools=()`. It is added to a policy already there, never sent twice.
7. **Bot identity never grants access or skips proof.** Verified-bot and signed-agent signals feed analytics only; proof of work and Turnstile run for agents as for people.
8. **Honeypots are out of agents' reach.** A honeypot sits beside its form, out of the accessibility tree and the tab order, and the runtime joins it to the form (`form` attribute) only after the first trusted input event there. A plain post never carries it. The comment and report forms do this from phase A; reader forms (RFC-0053 stage B) follow the same rule.
9. **Pages are checked as an agent reads them.** `render_page` gains an `agent` check group (accessible names, autocomplete tokens, controls covered at their centre, layout shift before the page settles, complete WebMCP tool forms): warnings for authors, failures in the platform's own Chrome tier.
10. **Discovery is honest.** The kit head links `llms.txt` only where the site serves it, and the WebSite JSON-LD carries a `SearchAction` only where search answers.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Wait until WebMCP is a standard | No churn | Forms ship without agent rules; the honeypot traps agents | The non-WebMCP parts are needed anyway |
| Imperative tools that post forms | Full control of schema and result | Skips the browser's review step; script on every form | Declarative keeps the person's review |
| `toolautosubmit` everywhere, consent as a parameter | Agents finish tasks end to end | An agent ticking consent is not the person's consent (GDPR Art. 7); one-shot phishing forms | Breaks decisions 3 and 4 |
| Gate forms on Web Bot Auth or verified bots | Fewer bots | Locks out people's own agents and assistive tools; identity is not intent | Decision 7 |
| No `Permissions-Policy` until tools exist | One header fewer | An embed or a later script could register tools on any page | `tools=()` costs nothing and closes it |

## Consequences

- **Positive:** pages work for agents the way they work for assistive technology, and authors see what an agent would trip on; the honeypot stops catching people's agents; no page can offer tools by accident.
- **Negative:** Chrome without WebMCP logs a console warning for the unknown `tools` feature on every page (a warning, never an error); the honeypot no longer catches a bot that posts the plain HTML form without script, which proof of work and the minimum fill time still meet.
- **Risks:** WebMCP renames again (one module to change); an agent fakes `SubmitEvent.agentInvoked` or ignores hints, so nothing on our side relies on them.
