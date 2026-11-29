> Parli italiano? Aiutaci a rivedere la traduzione italiana di Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Italian, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Italian has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Italian natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Italian: Core terms are consistent (raccolta, voce, campo, campi di elenco, scadenza, chiave agente, Scollega). Mixed 'connessi' (headings) vs 'collegare' (verbs) for connected agents; 'Ti rimanda' vs 'Ti riporta' on the consent screen; time operators carry articles that clash with the 'Adesso' value; 'deploy' left in English once while elsewhere 'Distribuisci'; several straight apostrophes in oauthConsent.

It left these 13 for a person who speaks Italian to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#italian-it)):

| Key | Draft | Why it is open |
|---|---|---|
| `connectedAgents:selfRegistered` | Registrato da sé, non verificato | 'Registrato da sé' is understandable but unidiomatic as a bare participle; 'Autoregistrato, non verificato' is the usual form. The negation 'non verificato' is correct. Keep identical to oauthConsent:who.selfRegistered. |
| `oauthConsent:who.selfRegistered` | Registrato da sé, non verificato | Same as connectedAgents:selfRegistered: 'Autoregistrato' reads more natural than 'Registrato da sé'. Negation is preserved. |
| `oauthConsent:who.thisComputerApp` | Ti riporta a un’app su questo computer ({scheme}:) | Sibling keys who.sendsBack and who.thisComputer use 'Ti rimanda a'; this one uses 'Ti riporta a'. Same meaning, but the consent screen should use one verb. |
| `oauthConsent:who.stepUp` | Questo agente è già collegato e chiede di più. Ciò che può fare oggi è spuntato. | 'oggi' is a literal rendering of 'today' in the sense of 'currently'; 'ora' or 'attualmente' reads better. |
| `oauthConsent:invalid.description` | È scaduta, ha già avuto risposta o è stata modificata lungo la strada. Avvia di nuovo la connessione dall'agente. | 'lungo la strada' is a literal calque of 'on the way'; 'durante il tragitto' / 'in transito' is more natural. Also uses a straight apostrophe (dall'agente) while most drafts use ’. |
| `oauthConsent:scopes.offline` | Resta collegato e rinnova da solo l'accesso, per al massimo 90 giorni, finché la connessione non viene revocata o il tuo accesso non termina. | Meaning and the 90-day limit are correct. Straight apostrophe (l'accesso) differs from the typographic ’ used by most drafts; same in oauthConsent:who.thisComputer, who.loopbackWarning, scopes.none, mode.description, mode.legend and connectedAgents:setup.needsPublicUrl. |
| `connectedAgents:title` | Agenti connessi | The heading uses 'connessi' while every verb on the same screen uses collegare/scollegare ('App che hai collegato', 'Nessun agente collegato', 'Scollega'). Both are normal Italian; a reviewer may prefer 'Agenti collegati' (and allTitle 'Agenti collegati di tutti') for one term. |
| `core:auth.setupDescription` | Hai aperto il link di configurazione mostrato da Cloudhal all’avvio o al deploy. L’account che crei ora diventa il proprietario; dopo, la registrazione si chiude. | Meaning is correct, including that sign-up closes afterwards. 'al deploy' keeps the English word while the rest of the file renders deploy as 'Distribuisci' (core:errors.api.gates_unsupported, build:chat.playgroundHint, listings:expiry.gatesUnsupported). |
| `listings:contentList.ops.lt` | {kind, select, time {è prima del} number {è minore di} other {è minore di}} | The time branches carry an article ('è prima del', 'è entro il', 'è dopo il', 'è dal') that fits a concrete date but not the 'Adesso' (Now) value option ('è prima del Adesso'). Article-free forms work with both: 'è prima di' / 'è entro' / 'è dopo' / 'è a partire da'. Applies to ops.lte, ops.gt and ops.gte too. |
| `listings:expiry.past` | {count, plural, =0 {Nessuna voce pubblicata l’ha ancora superata.} one {# voce pubblicata l’ha già superata.} many {# voci pubblicate l’hanno già superata.} other {# voci pubblicate l’hanno già superata.}} | The 'many' branch is '# voci' while every other plural in the file uses '# di voci' for many (e.g. collections:entries, fields:operation.done). |
| `fields:operation.revert` | Annulla | 'Annulla' is also the usual Cancel label, so a 'Revert' button next to 'Chiudi' may read as cancel. 'Ripristina' is unambiguous (reverting/reverted would follow: 'Ripristino…', 'Ripristinato'). |
| `fields:builder.moveUp` | Sposta su {name} | fields:builder.moveUp/moveDown use 'Sposta su/giù {name}' while listings:listFields.moveUp/moveDown use 'Sposta {label} in alto/in basso'. One pattern would be more consistent. |
| `connectedAgents:allDescription` | Le connessioni di ogni membro. Scollegarne una la chiude subito; il suo membro può collegarla di nuovo. | 'il suo membro' is a literal calque; 'il membro a cui appartiene' reads more naturally. |

Open term question:

- **it**: *self-registered* is “Registrato da sé”; “Autoregistrato” is the usual form. A reviewer may switch both labels.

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

Studio coins a few terms; Italian should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Italian |
|---|---|
| collection | raccolta |
| entry | voce |
| field | campo |
| listing fields | campi di elenco |
| structured data | dati strutturati |
| expiry | scadenza |
| Leave lists | Togli dagli elenchi |
| Hide the page | Nascondi la pagina |
| Ended (collection rule) | Terminata (regola della raccolta) |
| is before | è prima di |
| is on or before | è entro |
| is after | è dopo |
| is on or after | è a partire da |
| is less than | è minore di |
| is at most | è al massimo |
| is greater than | è maggiore di |
| is at least | è almeno |
| connected agent | agente connesso / collegato |
| agent key | chiave agente |
| self-registered | registrato da sé |
| not verified | non verificato |
| setup link | link di configurazione |
| permissions | autorizzazioni |
| agent mode | modalità dell’agente |
| Approve | Approva |
| Deny | Rifiuta |
| Disconnect | Scollega |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/it.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/it.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Italian line at the top was written by an AI as well; corrections welcome.
