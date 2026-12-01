> Spreek je Nederlands? Help ons de Nederlandse vertaling van Cloudhal Studio na te kijken.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Dutch, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Dutch has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Dutch natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Dutch: Core terms are consistent (collectie, item, veld, lijstvelden, agentsleutel, rechten). Connecting an agent is koppelen/ontkoppelen in connectedAgents but verbinden/verbinding in most of oauthConsent (title vs titleFrom even differ); deploy is 'deployen' except 'Implementeer' once.

It left these 8 for a person who speaks Dutch to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#dutch-nl)):

| Key | Draft | Why it is open |
|---|---|---|
| `oauthConsent:who.stepUp` | Deze agent is al verbonden en vraagt om meer. Wat hij nu mag, is aangevinkt. | Uses 'verbonden' where connectedAgents uses 'gekoppeld'. Same in oauthConsent:scopes.offline ('blijft verbonden'), invalid.description and who.lookalike ('verbinding' vs 'koppeling'). Consider koppelen/koppeling throughout the consent screen. |
| `build:chat.playgroundHint` | ‘Bouwen met AI’ draait op Workers AI, dat de playground niet heeft. Implementeer Cloudhal in je Cloudflare-account om het te gebruiken. | Deploy is 'deployen'/'Deploy' elsewhere (core:auth.setupDescription, core:errors.api.gates_unsupported, listings:expiry.gatesUnsupported); 'Implementeer' here also means implement rather than deploy. |
| `listings:structuredData.noDocument` | De pagina van dit item voert geen gestructureerde gegevens van dit type uit. | 'uitvoeren' mainly means execute/carry out; for markup a page emits, 'bevat' or 'geeft … mee' is clearer. Same in listings:structuredData.previewDescription ('Wat de pagina van dit item uitvoert'). |
| `collections:settings.listing` | Weergave | Heading 'Listing' (where entries appear on the public site) is 'Weergave' (display, view), while listing fields are 'Lijstvelden' and listing page 'Lijstpagina'. 'Vermelding' or 'Lijsten' may fit better. |
| `core:approvals.autoCheck.expires` | hij een gepubliceerd item eerder laat aflopen volgens de verloopdatum van de collectie | The collection has an expiry rule, not an expiry date; elsewhere it is 'verloopregel' (listings:ended.reason). |
| `fields:dialog.requiredHint` | Items in review of gepubliceerd hebben een waarde nodig. Concepten worden zonder opgeslagen. | 'in review' is English; 'ter beoordeling' / 'in beoordeling' is the normal Dutch, unless Studio's core catalog already uses 'review' as the status name. |
| `connectedAgents:setup.needsPublicUrl` | Claude.ai en ChatGPT verbinden vanaf hun eigen servers, die {url} niet kunnen bereiken. Start Studio met --base-url op een openbaar https://-adres, of gebruik een app op deze computer, zoals Claude Code of Codex. | Intransitive 'verbinden' is colloquial; 'maken verbinding vanaf' (or 'koppelen vanaf') is standard. |
| `fields:builder.moveUp` | {name} omhoog | fields:builder.moveUp/moveDown drop the verb ('{name} omhoog') while listings:listFields.moveUp/moveDown say '{label} omhoog verplaatsen'. Align them. |

## How long it takes

- **First pass: about 3,500 words** (the 494 strings and the items above). A few hours, in as many sittings as you like.
- **The whole catalog is about 30,000 words** (5,429 strings). The language counts as reviewed when people have approved all of it, so several reviewers can share it. Say below which areas you take.
- You do not need to code. You need to speak the language natively or near it, and to know how software in it usually talks to people.

## How to take part, and how to become a reviewer

1. Comment here that you are reviewing, and which areas.
2. **On [Hosted Weblate](https://hosted.weblate.org/engage/cloudhal/)** (the translation platform): sign in (a GitHub account works), open Cloudhal, pick your language. Every string is *Waiting for review*. Fix what reads wrong; Weblate checks every `{argument}` and plural form.
3. **To approve strings**, ask here for the reviewer role for your language. Reviewers approve strings on Weblate; once every string is approved, the owner marks the language reviewed in Studio and the menu stops calling it machine translated.
4. **Or in the repository**, if you prefer Git: [§7 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#7-reviewing-your-language) (export, edit the JSON, `pnpm i18n:import`, a pull request).

More: [Help translate Cloudhal](https://cloudhal.dev/docs/guides/help-translate).

## Glossary

Studio coins a few terms; Dutch should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Dutch |
|---|---|
| collection | collectie |
| entry | item |
| field | veld |
| listing fields | lijstvelden |
| structured data | gestructureerde gegevens |
| expiry | verloopdatum (regel: verloopregel) |
| Leave lists | Uit lijsten halen |
| Hide the page | Pagina verbergen |
| Ended (collection rule) | Beëindigd (collectieregel) |
| is before | is vóór |
| is on or before | is op of vóór |
| is after | is na |
| is on or after | is op of na |
| is less than | is kleiner dan |
| is at most | is hoogstens |
| is greater than | is groter dan |
| is at least | is minstens |
| connected agent | gekoppelde agent |
| agent key | agentsleutel |
| self-registered | zelf geregistreerd |
| not verified | niet geverifieerd |
| setup link | installatielink |
| permissions | rechten |
| agent mode | agentmodus |
| Approve | Goedkeuren |
| Deny | Weigeren |
| Disconnect | Ontkoppelen |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/nl.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/nl.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Dutch line at the top was written by an AI as well; corrections welcome.
