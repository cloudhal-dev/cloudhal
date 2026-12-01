> Talar du svenska? Hjälp oss att granska den svenska översättningen av Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Swedish, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (December 2026). Nobody who speaks Swedish has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Swedish natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the other languages' QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Swedish: it read all 5,429 strings, not only those. The terms are consistent (samling, post, fält, listfält, agentnyckel, inte verifierad, behörigheter), the register is *du* as in GNOME, KDE and Mozilla, and the status pages are impersonal. It fixed 39 clear errors, mostly agreement with a bare number ("1 operationer"), role names in lower case and *sen* (ago) for "late". A few choices apply to the whole language and are yours to confirm: role names are capitalised in running text (Ägare, Administratör, Redaktör, Författare, Medarbetare); "this Studio" is *den här Studion*; the plural of Release is *releaser*; mode names are *Planera / Manuellt / Ändringar / Auto / Förbigå*; elevation is *utökning*; "public" is *publik* in some namespaces and *offentlig* in others.

It left these 14 for a person who speaks Swedish to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#swedish-sv)):

| Key | Draft | Why it is open |
|---|---|---|
| `oauthConsent:who.stepUp` | Den här agenten är redan ansluten och ber om mer. Det den får göra i dag är markerat. | 'i dag' is a literal 'today'; the meaning is 'currently'. 'nu' may read better. |
| `core:agents.howModes.gated` | Väntar alltid på dig med en nyckel | Reads as 'waits for you holding a key'. Meaning: when the agent uses a key (not local bypass), this always waits for you. Decide whether to reorder. |
| `core:agents.connect.hints.stdio` | På din egen dator kör du stdio-servern i webbplatsmappen; ingen nyckel behövs. --mode anger hur den arbetar, och bara här kan det vara bypass. | 'bypass' is the CLI value of --mode, but the UI calls the mode Förbigå. Decide whether to name both so readers connect them. |
| `core:articleCorrections.description` | Läsarna ser dem i slutet av artikeln, nyast först, och den senaste blir artikelns Uppdaterad-datum. När en rättelse har publicerats ligger den kvar: den som får publicera kan formulera om den, ingen tar bort den. | English 'nobody removes it' is a rule (it cannot be removed); 'ingen tar bort den' is literal. Consider 'ingen kan ta bort den' to keep the guarantee explicit. |
| `core:taxonomy.health.missingPrimary` | Artiklar utan primärval för {singular} ({count}) | Agreement-free wording chosen because custom taxonomy names may be ett-nouns. If the reviewer accepts the risk, the natural form for en-nouns (kategori, tagg) is shorter. |
| `core:notifications.memberJoined.title` | {name} har anslutit | 'har anslutit' for a person joining the team can be read as connecting (the verb used for agents); same in account.access.featureHints.members ('Personer ansluter'). |
| `core:members.rank.role_too_high` | Din roll kan inte ge den här rollen. | Literal calque of "Your role can't give this role"; meaning is intact but a native phrasing would make the person the subject. invites.errors.rank ("Din roll kan inte bjuda in någon som {role}.") has the same pattern. |
| `connectedAgents:setup.hints.claudeAi` | Öppna Settings och sedan Connectors i Claude och lägg till en anpassad connector med den här URL:en. Claude öppnar Studio så att du kan godkänna den. | Mixes Claude's English UI names with 'anpassad connector'; decide whether to keep 'connector' (Claude's term) or write 'koppling'. Same in setup.hints.codex. |
| `collections:settings.listingDescription` | Var samlingens poster visas på den publika webbplatsen. | "public" is publik/publika in collections and comments (about 13 strings) but offentlig across core. Choose one and align every key. |
| `readers:ranges.all` | Hela tiden | "Hela tiden" usually means "constantly"; as the analytics range "All time" (also readers:periods.all) another wording may read better. |
| `scheduleSettings:health.state.late` | Sen | Scheduler state "Late" (also schedules:aside.scheduler.state.late). "Sen" is odd as a status; "Försenad" is the usual status word. |
| `scheduleSettings:health.lastTick` | Senaste tick {time} | "tick" is left in English here and in schedules:stalled.lastTick, aside.scheduler.lastTick, notices.stalled.body, stalled.late. Decide whether Swedish admins accept "tick" or prefer e.g. "Senaste körning"/"Senaste kontroll". |
| `comments:thread.showMore` | {count, plural, one {Visa # svar till} other {Visa # svar till}} | 'Visa 3 svar till' is idiomatic for 'show 3 more replies' but sits right under 'Svar till {name}' (Replies to), so 'till' can read as 'to'. |
| `fields:dialog.integerHint` | Avvisar decimaltal som 2,5. | The example decimal is written the Swedish way, 2,5. The hint describes values the field refuses, so the second pass kept the comma; switch to 2.5 if Studio's number inputs only take a dot. |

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

Studio coins a few terms; Swedish should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Swedish |
|---|---|
| collection | samling |
| entry | post |
| field | fält |
| listing fields | listfält |
| structured data | strukturerad data |
| expiry | utgång |
| Leave lists | Ta bort från listor |
| Hide the page | Dölj sidan |
| Ended (collection rule) | Avslutad (samlingsregel) |
| is before | är före |
| is on or before | är på eller före |
| is after | är efter |
| is on or after | är på eller efter |
| is less than | är mindre än |
| is at most | är högst |
| is greater than | är större än |
| is at least | är minst |
| connected agent | ansluten agent |
| agent key | agentnyckel |
| self-registered | självregistrerad |
| not verified | inte verifierad |
| setup link | konfigurationslänk |
| permissions | behörigheter |
| agent mode | agentläge |
| Approve | Godkänn |
| Deny | Neka |
| Disconnect | Koppla från |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/sv.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/sv.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Swedish line at the top was written by an AI as well; corrections welcome.
