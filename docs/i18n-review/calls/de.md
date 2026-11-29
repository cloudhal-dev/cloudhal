> Sprichst du Deutsch? Hilf uns, die deutsche Übersetzung von Cloudhal Studio zu prüfen.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks German, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks German has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak German natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in German: Plural of agent is 'Agents' in 7 keys (collections, connectedAgents, listings) but 'Agenten' in the 4 fields:* keys; aligned to 'Agents'. 'Approve' is 'zustimmen' on the consent screen but 'bestätigen' in the connectedAgents/core hints that describe that same step; 'deploy' is 'Deploye' in two errors but 'Stell … bereit' in build:chat.playgroundHint.

It left these 10 for a person who speaks German to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#german-de)):

| Key | Draft | Why it is open |
|---|---|---|
| `connectedAgents:emptyDescription` | Füge die MCP-URL dieses Studios zu Claude, ChatGPT, Cursor oder VS Code hinzu. Jede Verbindung bestätigst du hier. | 'approve' is 'bestätigen' here and in core:account.access.featureHints.mcpOauth, connectedAgents:setup.description and setup.urlDescription, but the consent screen's button and texts say 'Zustimmen' / 'Stimme nur zu'. Consider one verb, e.g. 'Jeder Verbindung stimmst du hier zu', so the hint matches the button the user will see. |
| `connectedAgents:lookalike` | Sieht aus wie {client}, aber nicht als solches geprüft | Neuter 'als solches' does not match 'der Client' or 'die App'. A gender-neutral wording avoids the problem, e.g. 'Sieht aus wie {client}, aber nicht als {client} geprüft'. |
| `connectedAgents:selfRegistered` | Selbst registriert, nicht geprüft | The negation is clear and the wording matches oauthConsent:who.selfRegistered. 'nicht verifiziert' would be closer to 'not verified', since 'geprüft' can also mean only 'reviewed'. If you change it, change both keys and connectedAgents:lookalike. |
| `core:errors.api.gates_unsupported` | Der Live-Server dieser Website unterstützt das noch nicht. Deploye zuerst die Website und versuche es dann erneut. | The anglicism 'Deploye' (also in listings:expiry.gatesUnsupported) sits next to 'Stell Cloudhal … bereit' in build:chat.playgroundHint. Developer jargon accepts it, but 'Stell zuerst die Website bereit' would be consistent. |
| `connectedAgents:allEmpty` | Noch niemand hat einen Agent per URL verbunden | Standard German declines 'Agent' as a weak noun ('einen Agenten'; likewise 'im Agenten' in oauthConsent:invalid.description). Tech German that keeps the English plural 'Agents' often writes 'einen Agent'. A native reviewer should pick one. |
| `oauthConsent:who.thisComputerApp` | Schickt dich zu einer App auf diesem Computer zurück ({scheme}:) | Its siblings who.sendsBack and who.thisComputer use 'Leitet dich zurück zu …'. Use the same verb for the same line on the consent screen. |
| `status:backBy` | Zurück bis {time} | As a fragment, 'Zurück bis' can read as 'back until'. 'Voraussichtlich zurück: {time}' or 'Wieder da um {time}' would be unambiguous for the public. |
| `listings:expiry.action` | Wenn ein Eintrag abgelaufen ist | The collection-rule end is 'Beendet'/'endete' in listings:ended.*, and its NOTE says it must read differently from an entry's own 'Expired'. 'Wenn ein Eintrag beendet ist' would keep the collection-rule term. |
| `fields:dialog.requiredHint` | Einträge in Prüfung oder veröffentlichte brauchen einen Wert. Entwürfe lassen sich ohne speichern. | Clumsy word order, and 'ohne' is left hanging. Suggestion: 'Einträge in Prüfung und veröffentlichte Einträge brauchen einen Wert. Entwürfe lassen sich auch ohne Wert speichern.' |
| `fields:dialog.errors.key.pattern` | Beginn mit einem Kleinbuchstaben; nur Buchstaben und Ziffern, bis zu 40. | The imperative 'Beginn' is correct, but it reads like the noun 'Beginn'. 'Beginne mit einem Kleinbuchstaben' is clearer. |

Open term question:

- **de**, **ru**, **uk**, **it**: the setup hints still use a second verb for approving or connecting in a few keys (listed as review items in the QA report).

## How long it takes

- **First pass: about 3,500 words** (the 494 strings and the items above). A few hours, in as many sittings as you like.
- **The whole catalog is about 30,000 words** (5,427 strings). The language counts as reviewed when people have approved all of it, so several reviewers can share it. Say below which areas you take.
- You do not need to code. You need to speak the language natively or near it, and to know how software in it usually talks to people.

## How to take part, and how to become a reviewer

1. Comment here that you are reviewing, and which areas.
2. **On [Hosted Weblate](https://hosted.weblate.org/engage/cloudhal/)** (the translation platform): sign in (a GitHub account works), open Cloudhal, pick your language. Every string is *Waiting for review*. Fix what reads wrong; Weblate checks every `{argument}` and plural form.
3. **To approve strings**, ask here for the reviewer role for your language. Reviewers approve strings on Weblate; once every string is approved, the owner marks the language reviewed in Studio and the menu stops calling it machine translated.
4. **Or in the repository**, if you prefer Git: [§7 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#7-reviewing-your-language) (export, edit the JSON, `pnpm i18n:import`, a pull request).

More: [Help translate Cloudhal](https://cloudhal.dev/docs/guides/help-translate).

## Glossary

Studio coins a few terms; German should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | German |
|---|---|
| collection | Sammlung |
| entry | Eintrag |
| field | Feld |
| listing fields | Listenfelder |
| structured data | strukturierte Daten |
| expiry | Ablauf |
| Leave lists | Aus Listen nehmen |
| Hide the page | Seite ausblenden |
| Ended (collection rule) | Beendet (Sammlungsregel) |
| is before | liegt vor |
| is on or before | liegt am oder vor |
| is after | liegt nach |
| is on or after | liegt am oder nach |
| is less than | ist kleiner als |
| is at most | ist höchstens |
| is greater than | ist größer als |
| is at least | ist mindestens |
| connected agent | verbundener Agent (Plural: Agents) |
| agent key | Agent-Schlüssel |
| self-registered | selbst registriert |
| not verified | nicht geprüft |
| setup link | Einrichtungslink |
| permissions | Berechtigungen |
| agent mode | Agent-Modus |
| Approve | zustimmen |
| Deny | ablehnen |
| Disconnect | trennen |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/de.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/de.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The German line at the top was written by an AI as well; corrections welcome.
