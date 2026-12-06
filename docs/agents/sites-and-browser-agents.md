# Sites and browser agents

People now let agents use the web for them: Gemini in Chrome, Claude in Chrome, Edge's agent mode, the `browser-use` library. These agents read a page's accessibility tree, fill forms and click for the person. Some browsers are also trying **WebMCP**, a way for a page to describe its own actions as tools.

This page is about the sites Cloudhal builds and the agents their readers use. Agents that *edit* a site still use the MCP server and its policy ([Agents and MCP](/docs/agents)). The design is [RFC-0056](../rfcs/0056-browser-agents-and-webmcp.md) ([ADR-0058](../adr/0058-browser-agents-on-sites.md)).

## What every site does today

Nothing here needs WebMCP. A browser without it ignores all of it.

- **`Permissions-Policy: tools=()`.** Every HTML page, preview and status page sends it. It says the page registers no WebMCP tools, and frames inside the page cannot either. A policy you set yourself keeps its own `tools` value.
- **No trap for agents.** The comment form's hidden `website` field is a trap for spam bots. It sits outside the `<form>` element and joins the form only after a person types. An agent that fills every field of the form never sees it. Reader forms keep their trap out of the accessibility tree.
- **Checks as an agent reads the page.** `render_page` has an `agent` group of checks:
  - `agent-name`: links, buttons and widgets without an accessible name;
  - `agent-autocomplete`: `autocomplete` values that are not valid;
  - `agent-occluded`: controls covered by something else at their centre;
  - `agent-cls`: layout shift while the page loads;
  - `agent-tool-form`: WebMCP tool forms with missing or too long attributes.

  They are warnings in `render_page`. Cloudhal's own browser tests treat them as failures on its component gallery.
- **A limit on site search.** `search.json` and the search page count each reader's requests. A reader is a keyed hash of their network, never the address itself. Past 60 requests in a burst, then one a second, they answer `429` with `Retry-After`. An agent that loops over search slows down. A person typing never notices. Requests that come with no address share one larger allowance.
- **Discovery.** In kit mode, the page head links the language's `llms.txt` (`<link rel="alternate" type="text/plain">`) when the site serves it. The home page's `WebSite` JSON-LD has a `SearchAction` when site search answers.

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
3. Deploy. Visitor pages carry the token as `<meta http-equiv="origin-trial">`. Previews and status pages never do. No script or CSP change comes with it.

Tokens expire. `cloudhal doctor` warns with `origin_trial_expired` when one has, so renew it and deploy again. It also warns when a token cannot be read (`origin_trial_unreadable`) or names another origin (`origin_trial_origin`).

## Coming next

These are planned and not shipped yet.

- **Forms as tools.** Reader forms will describe themselves with WebMCP's declarative attributes, behind a site setting, `agents.webmcp`. The person still reviews and sends the form. Consent is never something the agent can tick.
- **A search tool.** A read-only `search_site` tool for the reader's agent, behind the same setting.

When they ship, pages with the setting on will send `tools=(self)` instead of `tools=()`.

## Test with a browser agent

1. In Chrome, open `chrome://flags/#enable-webmcp-testing`, set it to **Enabled** and relaunch.
2. Open your site. In the console, `'modelContext' in document` is `true` when WebMCP is there.
3. Check the response headers: HTML pages send `Permissions-Policy: tools=()`.
4. Run `render_page` on the page and fix what the `agent` checks report, like accessibility problems.

In browsers without WebMCP, or in tests, load [`@w3c/webmcp-polyfill`](https://www.npmjs.com/package/@w3c/webmcp-polyfill) in your test page to call the same API. Use it in tests only, not on the live site. Chrome's [WebMCP guide](https://developer.chrome.com/docs/ai/webmcp) also lists an inspector extension.

WebMCP is a draft and still changes. Cloudhal will use only `document.modelContext`, behind feature detection, so a page works the same with and without it.
