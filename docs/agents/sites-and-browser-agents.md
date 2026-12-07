# Sites and browser agents

People now let agents use the web for them: Gemini in Chrome, Claude in Chrome, Edge's agent mode, the `browser-use` library. These agents read a page's accessibility tree, fill forms and click for the person. Some browsers are also trying **WebMCP**, a way for a page to describe its own actions as tools.

This page is about the sites Cloudhal builds and the agents their readers use. Agents that *edit* a site still use the MCP server and its policy ([Agents and MCP](/docs/agents)). The design is [RFC-0056](../rfcs/0056-browser-agents-and-webmcp.md) ([ADR-0058](../adr/0058-browser-agents-on-sites.md)).

## What every site does today

Nothing here needs WebMCP. A browser without it ignores all of it.

- **`Permissions-Policy: tools=()`.** Every HTML page, preview and status page sends it, unless the site offers its forms as tools ([below](#reader-forms-as-tools)). It says the page registers no WebMCP tools, and frames inside the page cannot either. A policy you set yourself keeps its own `tools` value.
- **No trap for agents.** The comment form's and reader forms' hidden `website` field is a trap for spam bots. It sits outside the `<form>` element and joins a post only after a person types in the form. An agent that fills every field of the form never sees it, and neither does WebMCP's list of the form's fields. It also stays out of the accessibility tree.
- **Checks as an agent reads the page.** `render_page` has an `agent` group of checks:
  - `agent-name`: links, buttons and widgets without an accessible name;
  - `agent-autocomplete`: `autocomplete` values that are not valid;
  - `agent-occluded`: controls covered by something else at their centre;
  - `agent-cls`: layout shift while the page loads;
  - `agent-tool-form`: WebMCP tool forms with missing or too long attributes.

  They are warnings in `render_page`. Cloudhal's own browser tests treat them as failures on its component gallery.
- **A limit on site search.** `search.json` and the search page count each reader's requests. A reader is a keyed hash of their network, never the address itself. Past 60 requests in a burst, then one a second, they answer `429` with `Retry-After`. An agent that loops over search slows down. A person typing never notices. Requests that come with no address share one larger allowance.
- **Discovery.** In kit mode, the page head links the language's `llms.txt` (`<link rel="alternate" type="text/plain">`) when the site serves it. The home page's `WebSite` JSON-LD has a `SearchAction` when site search answers.

## Reader forms as tools

A reader form (the `Form` component) can describe itself to the reader's browser agent with WebMCP's declarative attributes. A browser with WebMCP then lists the form as a tool. The agent fills it for the person, and the person reviews it and presses send.

**The setting.** The site setting `agents.webmcp` turns this on.

- New sites are created with it on. Sites created before it are off until you turn it on.
- Turn it on or off in Studio's **Site settings › Browser agents** (Administrators): *Follow the deployment*, *On* or *Off*. Or write `"agents": { "webmcp": true }` (or `false`) into the site document with the REST API's `PUT /api/sites/:siteId`; leave `webmcp` out to follow the deployment again. It takes effect at the next publish.
- A whole deployment can set the default for sites that have no setting yet: `"agents": { "webmcp": true }` in `cloudhal.json`. `cloudhal deploy` writes it on the site Worker as `CLOUDHAL_WEBMCP`. On a [self-hosted](../guides/self-host.md) installation, set `CLOUDHAL_WEBMCP=on` in the environment instead. A site's own setting always wins.
- Previews never offer tools.

**What a page with the setting on carries.**

- `Permissions-Policy: tools=(self)` on its published pages, instead of `tools=()`. Previews and status pages keep `tools=()`.
- On each Form whose site takes posts:
  - `toolname`: the Form's component id, with `-` as `_` (`contact_form`), at most 30 characters and unique on the page;
  - `tooldescription`: the Form's first Heading, a platform sentence for its purpose that names the site ("Send a message to Acme."), and a note that the reader reviews and sends it, at most 500 characters;
  - `toolparamdescription` on each field: its help, else its label, at most 150 characters. A Form whose field help is longer is refused when it is written.
- Never `toolautosubmit`. The platform decides it, and no component prop can set it. It is never drawn on a form with a consent box, a personal-data field (email, phone, name or address) or a `redirect`. Today that covers every form purpose, so the person always presses send.

**What the agent can and cannot do.**

- It cannot tick consent. A consent box has no `name`, so it is never one of the tool's parameters. Its state travels in the post as `_consent`, set by the page's form script.
- Its posts are labelled. When the browser says an agent submitted the form (`SubmitEvent.agentInvoked`), the post carries `_agent=1` and the delivered submission has the label `agent`. Nothing is stored: the label travels with the delivery, as `links` and `no-script` do.
- It hears back what the page shows. The form script answers the agent (`respondWith`) with the outcome (`sent`, `error` or `busy`) and the page's own note in the reader's language. For fields to fix, it also gets their names. It never gets a submitted value back.
- Proof of work and Turnstile run as for a person.

Without WebMCP the attributes do nothing, and the form works as before.

## A search tool for the reader's agent

With `agents.webmcp` on, a page also offers one read-only tool, `search_site`, where the site's search answers (the same pages that show the search form). It lets the reader's agent search the site without typing into the search box.

- **Where.** Published pages of a site with the setting on and search that answers: the Cloudflare site Worker and `cloudhal dev`, not a static build. Never on previews or status pages.
- **How it loads.** The page loads the first-party module `/_cloudhal/agent-tools.1.js` with `<script type="module" src>`, like Cloudhal's other scripts. No inline script, no CSP change. It is at most 1.5 KB gzipped.
- **What it does.** Nothing, unless the browser has WebMCP (`'modelContext' in document`). Then it registers `search_site` with `document.modelContext.registerTool`. The tool is same-origin only (no `exposedTo`), marked `readOnlyHint`, and marked `untrustedContentHint`, because results are text that people and agents wrote.
- **Input.** `query` (1 to 200 characters), and optionally `kind` (`page`, `article`, `term` or `author`) and `page` (1 to 50). The module checks the input itself and refuses anything else.
- **Answer.** `{ total, hits: [{ title, href, kind, snippet }] }` from the page's own `search.json`, in the page's language (`/tr/search.json` under `/tr/`). Snippets are plain text, 1,500 characters in all. Links to other origins are dropped. It never calls another origin.
- **Limits.** The search limit above applies. Past it, the tool answers `{ error: "busy", retryAfter }` with the seconds from `Retry-After`, and the agent should wait. Other failures answer `{ error: "unavailable" }` or `{ error: "invalid_input" }`, never an exception.
- **No write tools.** Writes from a reader's browser stay forms, which the person reviews and sends.

## Agents in analytics

Studio's Analytics screen has a **Crawlers and agents** card. Its **Agents for people** tab lists agents acting for a person, apart from crawlers.

- On Cloudflare, the site reads Cloudflare's verified-bot signals first: `request.cf.botManagement.verifiedBot`, `request.cf.botManagement.signedAgent` and `request.cf.verifiedBotCategory`. These need Cloudflare Bot Management on the zone.
- A signed agent (Web Bot Auth) or the category "AI Assistant" counts as an agent. A signed agent with an unknown user agent is shown as `signed-agent`.
- Without the signals, the user agent decides. ChatGPT-User, Claude-User and Perplexity-User count as agents, since each fetches a page because a person asked just then. GPTBot, ClaudeBot and the other crawlers stay crawlers.
- A verified bot or agent is not counted as a page view. Only pages the site rendered are seen, so cached answers are missed and the numbers are lower bounds.
- Only the name is stored, never the signals or the user agent.

## Bot identity never grants access

Being a verified bot or a signed agent changes what analytics count. It never changes an answer.

- No page, form, search or rate limit treats a verified agent differently from anyone else.
- A verified agent still solves proof of work and Turnstile like a person.
- A signature proves who runs the agent, not what the person wants. Cloudhal does not check Web Bot Auth signatures itself yet.

## Try a Chrome origin trial

Chrome lets a site turn on an experimental feature, such as WebMCP, for its visitors with an origin-trial token.

1. Register your site's exact origin in Chrome's origin-trials console.
2. Put the token in `cloudhal.json`: `"agents": { "originTrialToken": "<token>" }`. When the site answers on several hostnames, use a map from hostname to token. A hostname that is not in the map gets the primary domain's token.
3. Deploy. On a self-hosted installation, put the token (or the map as JSON) in the `CLOUDHAL_ORIGIN_TRIAL` environment variable instead and restart. Visitor pages carry the token as `<meta http-equiv="origin-trial">`. Previews and status pages never do. No script or CSP change comes with it.

Tokens expire. `cloudhal doctor` warns with `origin_trial_expired` when one has, so renew it and deploy again. It also warns when a token cannot be read (`origin_trial_unreadable`) or names another origin (`origin_trial_origin`).

## Test with a browser agent

1. In Chrome, open `chrome://flags/#enable-webmcp-testing`, set it to **Enabled** and relaunch.
2. Open your site. In the console, `'modelContext' in document` is `true` when WebMCP is there.
3. Check the response headers: HTML pages send `Permissions-Policy: tools=()`, or `tools=(self)` on a site with `agents.webmcp` on.
4. On a published page with a Form, open the WebMCP inspector extension: the form is listed under its `toolname`. Ask the agent to fill it. The browser focuses the send button and waits for you.
5. On a page with the search form, the inspector also lists `search_site`. Call it with `{ "query": "…" }` and compare the hits with the search page.
6. Run `render_page` on the page and fix what the `agent` checks report, like accessibility problems.

In browsers without WebMCP, or in tests, load [`@w3c/webmcp-polyfill`](https://www.npmjs.com/package/@w3c/webmcp-polyfill) in your test page to call the same API. Use it in tests only, not on the live site. Chrome's [WebMCP guide](https://developer.chrome.com/docs/ai/webmcp) also lists an inspector extension.

WebMCP is a draft and still changes. Cloudhal uses only `document.modelContext`, behind feature detection, so a page works the same with and without it.
