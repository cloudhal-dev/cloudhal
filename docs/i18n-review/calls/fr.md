> Vous parlez français ? Aidez-nous à relire la traduction française de Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks French, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks French has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak French natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in French: The register is split: about 50 keys use 'vous' but 21 keys use 'tu', mostly the fields namespace plus four core:errors.api keys and connectedAgents:setup.needsPublicUrl. Self-registered is 'Auto-enregistré' in connectedAgents but 'Auto-inscrit' on the consent screen. oauthConsent and status use straight apostrophes.

It left these 7 for a person who speaks French to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#french-fr)):

| Key | Draft | Why it is open |
|---|---|---|
| `oauthConsent:description` | Un agent demande à travailler dans ce Studio pour vous. Vérifiez ce qu'il peut faire avant d'approuver. | Typography: every oauthConsent:* and status:* value uses the straight apostrophe ' (ce qu'il, d'approuver, l'agent, n'est pas), while the rest of the file uses the typographic ’. Normalise to ’ in those two files. |
| `listings:contentList.ops.lt` | {kind, select, time {est avant} number {est inférieur à} other {est inférieur à}} | If ops.lte/gte become 'est antérieur ou égal à' / 'est postérieur ou égal à', consider 'est antérieur à' / 'est postérieur à' for lt/gt (time) so the four time operators read as one set. 'est avant' / 'est après' are also correct. |
| `listings:filters.past` | {label} : passés | 'passés' (and 'tous' in filters.any) are masculine plural, but the things being filtered are 'entrées' (fem.). es uses feminine 'pasadas'. Consider 'passées' / 'toutes', or a neutral wording ('{label} : dans le passé', '{label} : indifférent'). |
| `fields:dialog.keyHint` | Le nom que les agents et les thèmes donnent à ce champ. En lowerCamelCase, comme startsAt ; non modifiable une fois enregistrée. | 'enregistrée' (fem.) has no feminine antecedent in the sentence ('Le nom', 'ce champ'). Use 'enregistré', or start with 'La clé que les agents…'. |
| `connectedAgents:description` | Les apps que vous avez connectées par URL, comme Claude, ChatGPT ou Cursor. Chacune agit en votre nom, jamais au-delà de votre rôle, jusqu’à ce que vous la déconnectiez. | The meaning and 'jamais au-delà' are correct. Note that connectedAgents:* says 'app' while connectedAgents:setup.description and oauthConsent:who.thisComputer* say 'application'. Pick one. |
| `fields:dialog.errors.options.value` | Les valeurs utilisent des minuscules, des chiffres et des tirets. | 'tirets' here, 'traits d’union' in collections:create.keyHint for the same rule (hyphens). Use 'traits d’union' in both. |
| `status:backBy` | De retour le {time} | EN 'Back by {time}' gives a time by which the site will be back. 'le {time}' only fits a bare date. If {time} includes a time of day, consider 'De retour vers {time}' or 'Retour prévu : {time}'. |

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

Studio coins a few terms; French should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | French |
|---|---|
| collection | collection |
| entry | entrée |
| field | champ |
| listing fields | champs de liste |
| structured data | données structurées |
| expiry | expiration |
| Leave lists | Retirer des listes |
| Hide the page | Masquer la page |
| Ended (collection rule) | Terminée (règle de la collection) |
| is before | est avant |
| is on or before | est antérieur ou égal à |
| is after | est après |
| is on or after | est postérieur ou égal à |
| is less than | est inférieur à |
| is at most | est au plus |
| is greater than | est supérieur à |
| is at least | est au moins |
| connected agent | agent connecté |
| agent key | clé d’agent |
| self-registered | auto-enregistré |
| not verified | non vérifié |
| setup link | lien de configuration |
| permissions | autorisations |
| agent mode | mode de l’agent |
| Approve | approuver |
| Deny | refuser |
| Disconnect | déconnecter |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/fr.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/fr.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The French line at the top was written by an AI as well; corrections welcome.
