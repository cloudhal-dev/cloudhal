# RFC-0056: Browser agents and WebMCP

- Status: Draft
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-06
- Related: RFC-0052 (markup contract, `PrimitiveSpec`, runtime-module pipeline), RFC-0053 (reader forms), RFC-0054 (intents, docs), RFC-0055 (kit search upgrades), RFC-0021 (`render_page`), RFC-0006 (analytics, crawler classes), RFC-0007 (comments, proof of work), RFC-0044 (MCP OAuth), #395 (passkeys), `docs/security/threat-model.md` promises 2, 4 and 8.
- Code read (`origin/main` at `9f74731d`, 0.13.0 plus RFC-0052–0055 docs):
  - `packages/astro-renderer/src/`: `csp.ts`, `static-headers.ts`, `cloudflare-entry.ts`, `kit-layout.ts`, `components/KitLayout.astro`, `search.ts`, `search-dialog.ts`, `seo.ts`, `feeds.ts`, `locale-feeds.ts`, `comments-html.ts`, `client-modules/registry.ts`, `surfaces/define.ts`, `surfaces/markup.ts`.
  - `packages/core-ts/src/surfaces/catalog/{spec,intent}.ts`; `packages/comments/src/{pipeline,pow,limits}.ts`; `packages/analytics/src/{ua,beacon}.ts`.
  - `packages/api/src/{app,governance}.ts`, `auth/principal.ts`, `routes/approvals.ts`; `packages/agent-runtime/src/{policy,audit}.ts`.

## Summary

People now hand their browser to agents (Gemini in Chrome, Claude in Chrome, Edge's agent mode, the `browser-use` library). Those agents read the accessibility tree, fill forms and click on a person's behalf. Chrome and Edge are trialling **WebMCP**, a way for a page to describe its own actions as tools. This RFC makes Cloudhal sites good for those agents and safe with them. Their HTML is checked as an agent sees it. Reader forms (RFC-0053) describe themselves with WebMCP's declarative attributes, a read-only site search tool comes later behind a setting, and Studio is closed to browser agents and records which channel made each change.

## Motivation

- **Agents use the site the way assistive technology does.** Every vendor documents the accessibility tree as the main page model, with screenshots as a fallback. Chrome's Lighthouse 13.7 added an `agentic-browsing` category: accessible names, `autocomplete-valid`, WebMCP form coverage, CLS and `llms.txt`. Cloudhal already writes roles from specs (`surfaces/define.ts:77-130`) and has a labelled kit layout, but nothing checks pages the way an agent reads them.
- **Reader forms are coming, and an agent will fill them.** RFC-0053 adds contact, feedback and RSVP forms. An agent filling one must not tick consent for the person, must not fall into the honeypot (`comments-html.ts:246-251` drops it silently and answers as if it were stored), and its post should be recorded as agent-assisted.
- **WebMCP has stabilised enough to plan for, not enough to bet on.**
  - It is a W3C Web Machine Learning CG draft (4 Dec 2026). Chrome's origin trial runs from Chrome 149 and was extended to 162; Edge 150 has one too.
  - The getter moved from `navigator` to `document.modelContext` (27 May 2026). `provideContext` and `requestUserInteraction` were removed. The declarative form API was moved out of the spec into its explainer (8 Oct 2026), but Chromium implements it.
  - A design must use only what is stable, detect features, and degrade to plain HTML.
- **Studio has a hole browser agents can walk through.**
  - A cookie session is a `human` principal with no mode (`principal.ts:86-96`, `policy.ts:301-305`). A browser agent driving a signed-in owner's Studio can publish, roll back, approve its own MCP agent's requests (`approvals.ts:253-275`), raise a key's autonomy, mint keys and accept OAuth consent.
  - Audit rows record no channel (`audit.ts:6-35`), so all of it reads as the person.
  - Threat-model promise 2 ("a signed-in person decides in Studio") assumes a human at the keyboard.
- **Nothing in the repo mentions browser agents, WebMCP or Web Bot Auth** (`docs/`, code, issues). The generative UI v2 RFCs left room for this (`PartSpec.attrs`, the runtime-module pipeline) without naming it.

## Proposal

### 1. Scope and stance

- **Visitor sites serve browser agents. Studio does not.** Agents change sites through the policy-guarded MCP server (ADR-0004, ADR-0011), never by clicking in Studio.
- **Plain HTML first.** Every feature here is an attribute, a header or a file that a browser without WebMCP ignores. No page needs WebMCP to work.
- **Only stable surface.**
  - Detect with `'modelContext' in document` (and `'agentInvoked' in SubmitEvent.prototype` for forms).
  - Never use `navigator.modelContext`, `provideContext` or `requestUserInteraction`.
  - Track the spec in one module, so a rename is one change.

### 2. Agent-readable HTML (the baseline, every site)

- **Checks.** `render_page` (RFC-0021) and RFC-0052's Chrome test tier gain an `agent` group mirroring Lighthouse's `agentic-browsing` audits:
  - every interactive element has an accessible name;
  - `autocomplete` tokens are valid (RFC-0053's closed set);
  - no control sits under an overlay at its centre point;
  - CLS stays at most 0.1 after load;
  - forms carrying `toolname` are complete (§3).

  Findings are warnings in `render_page` and failures in the platform's own test tier (the kit, primitives, the starter).
- **Honeypots are invisible to agents.** The `website` honeypot leaves the agent-visible form.
  - The comment and reader forms keep it outside the accessibility tree (already `aria-hidden`, `tabindex=-1`).
  - It moves out of the `<form>` element into a sibling, joined with the `form` attribute only by the runtime module after the first real input event.
  - An agent that fills every named control in the DOM therefore never sees it. A no-JS post never carries it, which RFC-0053 already treats as `held`.
- **Discovery, cheap and honest:**
  - `<link rel="alternate" type="text/plain" href="/llms.txt">` in the kit head;
  - a `SearchAction` in the WebSite JSON-LD (`seo.ts`) when search is on.

  Markdown page twins, aipref `Content-Usage` and Agentic Resource Discovery (`/.well-known/ard.json`) are deferred (§"Rejected and deferred").

### 3. Declarative WebMCP on reader forms

A `Form` (RFC-0053) renders WebMCP's declarative attributes when the site setting `agents.webmcp` is on. The default is on for new sites and off for existing ones until the owner turns it on in Settings.

| Attribute | On | Value | Source |
|---|---|---|---|
| `toolname` | `<form>` | `[a-z][a-z0-9_]{0,29}`, from the form's `ref` (`contact_form`), unique on the page | platform |
| `tooldescription` | `<form>` | ≤ 500 characters: a platform sentence per purpose ("Send a message to {site}") plus the form's title | platform text plus the title, which already passes RFC-0053's text scan |
| `toolparamdescription` | each field | ≤ 150 characters: the field's help, else its label | field text, same scan |
| `toolautosubmit` | `<form>` | **never** on a form with the consent box, a personal-data field (`email`, `tel`, `name`, address tokens) or a `redirect`; allowed only on search-like forms with none of those | platform rule |

- The attributes are part of the `Form` spec's root `attrs` (RFC-0052 `PartSpec.attrs`, `spec.ts:63`). They are additive, so the markup golden file records a minor change.
- **Consent stays the person's.** Without `toolautosubmit`, the browser focuses the submit button and the agent asks the person to review and send.
  - The platform-drawn consent checkbox has no `name` (its state travels as the envelope key `_consent` set by the runtime module from the checkbox). No declarative mapping can therefore offer it as a parameter.
  - A post whose `_consent` is missing is refused as today.
- **Agent-assisted posts are labelled.**
  - `form.1.js` (RFC-0053) reads `SubmitEvent.agentInvoked`. When it is true, the post adds the envelope key `_agent=1`, and the submission gets the label `agent` (a new value in `form-submission.labels`).
  - Studio shows it. Notification rules may treat it differently later.
  - The runtime answers the agent through `event.respondWith(promise)`. It resolves to the same short outcome the page shows (`sent`, `held`, `error`, `busy`) and never echoes the submitted values.
- **Proof stays.** Proof of work and Turnstile run as for a person. An agent in the person's browser solves proof of work like the person would. A verified agent is not exempt (§6).
- **Catalog checks** (`checks/rules.ts`) refuse a `Form` whose title or field help would push past the budgets. RFC-0054's intent text for `Form` tells authoring agents that the form is also a browser-agent tool, so its title should say what it does.

### 4. Imperative read-only tools (later, behind the same setting)

- One first-party module, `agent-tools.1.js`, goes through RFC-0052's pipeline: registry entry, lock row, gzip budget ≤ 1.5 KB, sink allowlist.
  - It is loaded only when `agents.webmcp` is on and `'modelContext' in document`.
  - It registers tools with `document.modelContext.registerTool(tool, { signal })` and never sets `exposedTo`, so tools are same-origin only.
- **First tool:** `search_site`.

  ```json
  {
    "name": "search_site",
    "title": "Search this site",
    "description": "Search the published pages and articles of this site.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": { "type": "string", "maxLength": 200 },
        "kind": { "type": "string", "enum": ["page", "article", "term", "author"] },
        "page": { "type": "integer", "minimum": 1, "maximum": 50 }
      },
      "required": ["query"],
      "additionalProperties": false
    },
    "annotations": { "readOnlyHint": true, "untrustedContentHint": true }
  }
  ```

  - `execute` calls `/search.json` (`search.ts:65-119`) same-origin and returns `{ total, hits: [{ title, href, kind, snippet }] }`.
  - Snippets are plain text (`snippetHtml` stripped by `textContent`), capped at 1.5K characters in all.
  - `untrustedContentHint` is set because the results are site text that agents and readers may have written.
- **Rate limit.** `search.json` gains a per-IP-HMAC limit like comments (`limits.ts`). Agents call tools faster than people type.
- **No write tools.** Writes from a visitor's browser are forms, and forms are §3. A tool that writes without the form's review step is out of scope.

### 5. Headers and the origin trial

- **`Permissions-Policy: tools=(self)`** goes on visitor HTML when `agents.webmcp` is on, and **`tools=()`** otherwise. `tools=()` is always sent on previews, status pages, embeds and every Studio, admin and API response. It is added where the CSP is set (`cloudflare-entry.ts:465-478`, `static-headers.ts:39-58`) without growing `cloudflare-entry.ts` past its baseline: the header lives in `csp.ts`.
- **Origin trial.**
  - `cloudhal.json` `agents.originTrialToken` (a string, or per-domain map) adds `<meta http-equiv="origin-trial" content="…">` to the kit head.
  - Tokens are exact-origin and public by design.
  - `cloudhal doctor` warns when the token is past its expiry. The token holds that date, so the check needs no network.
- No change to `script-src`: the module is `'self'`.

### 6. Bot identity

- The site Worker reads Cloudflare's verified-bot signals when present (`request.cf.verifiedBotCategory`, the signed-agent "Agent" category). Analytics (`ua.ts`, `beacon.ts`) classifies by these before the user agent string, so Studio's Crawlers card can show "agents acting for a person" apart from crawlers.
- No access decision rests on bot identity. Signatures prove who operates the agent, not what the person wants. Forms and search treat verified agents like any visitor.
- Verifying Web Bot Auth signatures ourselves (`draft-ietf-webbotauth-httpsig-protocol`) waits until the draft settles (open question 4).

### 7. Studio is closed to browser agents

- **No tools.** Studio registers no WebMCP tools and sends `Permissions-Policy: tools=()`. Its threat model says so.
- **Channel on every audit row.**
  - Audit rows gain an optional `channel`: `studio` (cookie session), `rest` (other REST), `mcp` (an agent key or OAuth token), `schedule` or `cli`. It is written by `writerOf` (`governance.ts:223-231`) and by the MCP and scheduler paths.
  - It is a contract change (`audit` schema, additive) through `pnpm gen`.
  - Studio's activity view and `audit:read` exports show it.
- **Detection is not attempted.** A browser agent in a person's session looks like the person. Anything that claims to detect it is a heuristic an attacker controls.
- **Sensitive actions get step-up instead** (owner decides, open question 1):
  - approving or denying an agent request;
  - granting an elevation;
  - minting a key;
  - accepting OAuth consent;
  - changing members.

  These require a fresh authentication within the last 5 minutes: a passkey assertion once #395 lands, else the password. Browser agents are told by their vendors to hand sign-in back to the person (Gemini, Edge and Claude all do), so this puts a person back in the loop where promise 2 needs one.
- **Threat model.** A new paragraph under promise 2, plus an accepted-risk entry, cover a browser agent acting in a signed-in session: what step-up covers, what it does not (ordinary edits and publishes), and that the audit `channel` cannot tell the person from their agent.

### 8. The agent layer

- RFC-0054's `Form` intent and docs get one sentence on browser agents.
- `get_catalog`'s `forms` topic notes that `toolautosubmit` is platform-decided.
- The MCP tool `render_page` reports the `agent` check group (§2).
- `docs/agents/` gets a page, "Sites and browser agents": what Cloudhal emits, how to turn it on, how to test with `chrome://flags/#enable-webmcp-testing` and `@w3c/webmcp-polyfill`.

### Invariants

1. A page works the same with and without WebMCP. Every WebMCP feature is an attribute, header or module that a browser without it ignores.
2. No form that holds the consent box or personal data submits itself on an agent's behalf. `toolautosubmit` is platform-decided, never an agent-authored prop.
3. Consent is never a tool parameter.
4. Tools are same-origin only (`exposedTo` is never set), and the only imperative tools are read-only.
5. Tool descriptions are platform text, or agent text that already passed RFC-0053's scan, within Chrome's budgets (name 30, description 500, parameter 150 characters).
6. Studio, admin, API, previews and status pages send `Permissions-Policy: tools=()` and register no tools.
7. Bot identity never grants access or skips proof.
8. CSP is unchanged: `script-src 'self'`, no inline scripts.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Do nothing until WebMCP is a standard | No churn | Forms ship without agent rules, the honeypot traps agents, and the Studio gap stays | The non-WebMCP parts (honeypot, consent, channel, step-up) are needed anyway |
| Imperative tools for forms (`registerTool` with `execute` posting) | Full control of schema and result | Skips the browser's review step, so the agent submits for the person; needs script for every form | Declarative keeps the person's review and works without our script |
| `toolautosubmit` everywhere, with consent as a parameter | Agents complete tasks end to end | An agent ticking consent is not the person's consent (GDPR Art. 7); phishing-shaped forms become one-shot | Breaks invariants 2 and 3 |
| Detect browser agents in Studio and block them | Closes the gap directly | Heuristic, spoofable, and it would also block assistive technology | Step-up plus channel is honest about what can be known |
| Expose Studio actions as WebMCP tools behind agent policy | One more way for agents to edit | Duplicates MCP with weaker identity: cookie, not key | MCP already is the agent door |
| Gate forms on Web Bot Auth or verified bots | Fewer bots | Locks out people's own agents and unsigned assistive tools; identity is not intent | Invariant 7 |
| Ship our own `agents.json` or NLWeb endpoint | More discovery | No traction found in 2026 | Revisit with ARD (deferred) |

## Rejected and deferred

- **Deferred:**
  - Markdown twins (`rel="alternate" type="text/markdown"`).
  - aipref `Content-Usage` in `robots.txt` and as a header, until the drafts become RFCs.
  - ARD `/.well-known/ard.json` pointing at the deployment's MCP server card. It is cheap, but the spec is v0.91.
  - Our own Web Bot Auth verification.
- **Rejected:**
  - write tools beyond forms;
  - `exposedTo` / cross-origin tools;
  - WebMCP in Studio;
  - UA-based access control.

## Compatibility & migration

- **Contracts (additive, `pnpm gen`):**
  - `form-submission.labels` gains `agent` (RFC-0053's schema, not yet shipped, so it lands with RFC-0053 B);
  - audit rows gain optional `channel`;
  - `cloudhal.json` gains `agents: { webmcp?: boolean, originTrialToken?: string | Record<string, string> }`;
  - site settings gain `agents.webmcp`.

  No `schemaVersion` bump.
- **Catalog:** the `Form` markup golden file gains attributes, which is a minor change (RFC-0051 §1). The runtime golden file gains `agent-tools`.
- **Existing sites:** nothing changes until the owner turns `agents.webmcp` on. The honeypot move (§2) and the `Permissions-Policy` header apply to everyone, and both are invisible to people.
- **Rollback:** turn `agents.webmcp` off. Pages lose the attributes and the module on the next render, with no data migration. Step-up has its own switch until passkeys land (open question 1).

## Security & policy impact

- **New scopes:** none.
- **New approval points:** step-up on the five sensitive Studio actions (§7). It is an addition to promise 2.
- **Prompt injection:** search results are marked `untrustedContentHint`; descriptions are platform text or scanned text. The spec warns that hints can be faked, so nothing on our side relies on an agent honouring them.
- **Tenant isolation:** tools are same-origin; `tools=()` keeps embeds and previews out.
- **Personal data:** tool results carry no submitted values; `respondWith` returns only the outcome.
- **Threat model:** promise 2 and the accepted risks are updated (§7). Promise 4 lists `agent-tools.N.js` among the first-party scripts.

## Rollout phases

Each row is one PR. Phase B depends on RFC-0053 B (submissions); the others do not.

| Step | Work | Acceptance |
|---|---|---|
| A | `Permissions-Policy` header; audit `channel` (schema, writers, Studio column); honeypot move for comments; `render_page` `agent` group; `llms.txt` link; `SearchAction` | Header on every visitor and admin response; an MCP publish and a Studio publish show different channels; an agent filling every named control of the comment form never fills the honeypot (Chrome tier); JSON-LD validates |
| B | Declarative attributes on `Form`; consent without `name`; `_agent` envelope key and `agent` label; `respondWith`; catalog budgets; `agents.webmcp` setting | With the flag on in Chrome, the form appears as a tool; no `toolautosubmit` where invariant 2 forbids it; an agent-invoked post is stored labelled `agent`; with WebMCP absent, the HTML equals today's apart from the attributes |
| C | `agent-tools.1.js` with `search_site`; `search.json` rate limit; origin-trial token setting and `doctor` check | Tool lists and runs in Chrome with the flag; ≤ 1.5 KB gzip; no network call outside the origin; 429 past the limit |
| D | Step-up for the five actions (with or after #395); threat-model update | Approving an agent request with a session older than 5 minutes asks for re-authentication; the audit row shows `channel: studio` |
| E | Verified-agent class in analytics; `docs/agents/` page | Crawlers card separates agents from crawlers; docs page published |

## Open questions

1. **Step-up now or with passkeys?** Recommended: build step-up in D with password re-entry and switch to passkeys when #395 lands. The gap is open today.
2. **Default for `agents.webmcp`.** Recommended: on for new sites (the attributes are inert without WebMCP) and off for existing ones until the owner turns it on, announced in the release notes.
3. **Should `toolautosubmit` ever appear on a reader form?** Recommended: only on forms with no personal-data field, no consent and no redirect, which today means none of RFC-0053's purposes. Keep the rule so search-like forms can use it later.
4. **Our own Web Bot Auth verification.** Recommended: wait for `draft-ietf-webbotauth-httpsig-protocol` to leave draft. Use Cloudflare's signals meanwhile.
5. **`respondWith` payload.** Recommended: return the outcome word and the page's own note text in the person's language. Never return field values.

## Sources

- WebMCP draft CG report and explainers: https://webmachinelearning.github.io/webmcp/ · https://github.com/webmachinelearning/webmcp (`declarative-api-explainer.md`, `continuations-explainer.md`, `implementation-status.md`)
- Chrome: https://developer.chrome.com/docs/ai/webmcp · https://developer.chrome.com/docs/ai/webmcp/declarative-api · https://developer.chrome.com/docs/ai/webmcp/secure-tools · https://developer.chrome.com/blog/ai-webmcp-origin-trial · https://chromestatus.com/feature/5117755740913664 · https://developer.chrome.com/blog/agent-ready-toolkit · https://web.dev/articles/ai-agent-site-ux
- Lighthouse `agentic-browsing` audits: https://github.com/GoogleChrome/lighthouse (`core/audits/agentic/*`)
- Vendors: https://blog.google/security/architecting-security-for-agentic/ · https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely · https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool · https://developers.openai.com/commerce/agent-access · https://support.microsoft.com/en-us/topic/copilot-actions-in-edge-5ed5e17e-42df-40a3-984a-20420eba86e2 · https://github.com/browser-use/browser-use
- Identity and preferences: https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/ · https://developers.cloudflare.com/bots/concepts/bot/signed-agents/ · https://developers.cloudflare.com/bots/concepts/bot/verified-bots/ · https://datatracker.ietf.org/doc/draft-ietf-aipref-attach/ · https://llmstxt.org/ · https://agenticresourcediscovery.org/spec/
