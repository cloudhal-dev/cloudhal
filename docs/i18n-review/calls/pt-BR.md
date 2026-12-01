> Você fala português? Ajude a revisar a tradução do Cloudhal Studio para o português do Brasil.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Portuguese (Brazil), but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Portuguese (Brazil) has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Portuguese (Brazil) natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Portuguese (Brazil): Terms are consistent (coleção, entrada, campo, campos de listagem, expiração, chave de agente, Desconectar, função for role, Implantar for deploy). Minor: search verb alternates Buscar/Pesquisar; 'De volta em' changes 'by' to 'at'.

It left these 6 for a person who speaks Portuguese (Brazil) to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#portuguese-brazil-pt-br)):

| Key | Draft | Why it is open |
|---|---|---|
| `oauthConsent:who.stepUp` | Este agente já está conectado e pede mais. O que ele pode fazer hoje está marcado. | 'hoje' is a literal rendering of 'today' meaning 'currently'; 'agora' / 'atualmente' reads better. |
| `oauthConsent:who.thisComputerApp` | Leva você de volta a um app deste computador ({scheme}:) | Sibling keys use 'Leva você de volta para … neste computador'; this one switches to 'a … deste computador'. Align them. |
| `listings:contentList.ops.lte` | {kind, select, time {é em ou antes de} number {é no máximo} other {é no máximo}} | 'é em ou antes de' / 'é em ou depois de' (ops.gte) are literal and clunky; filter UIs in pt-BR usually say 'é até' / 'é a partir de' or 'é igual ou anterior a' / 'é igual ou posterior a'. Meaning is correct. |
| `listings:expiry.past` | {count, plural, =0 {Nenhuma entrada publicada passou da data ainda.} one {# entrada publicada já passou da data.} many {# entradas publicadas já passaram da data.} other {# entradas publicadas já passaram da data.}} | The 'many' branch is '# entradas' while every other plural in the file uses '# de entradas' for many. |
| `core:collectionList.search` | Buscar entradas | Search is 'Buscar' here but 'Pesquisar' in collections:search; site search is 'busca'. Pick one verb for search fields. |
| `collections:icons.briefcase` | Pasta | 'Pasta' most often means folder in pt-BR UI; for an icon name 'Maleta' avoids confusion with a folder icon. |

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

Studio coins a few terms; Portuguese (Brazil) should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Portuguese (Brazil) |
|---|---|
| collection | coleção |
| entry | entrada |
| field | campo |
| listing fields | campos de listagem |
| structured data | dados estruturados |
| expiry | expiração |
| Leave lists | Sair das listas |
| Hide the page | Ocultar a página |
| Ended (collection rule) | Encerrada (regra da coleção) |
| is before | é antes de |
| is on or before | é em ou antes de |
| is after | é depois de |
| is on or after | é em ou depois de |
| is less than | é menor que |
| is at most | é no máximo |
| is greater than | é maior que |
| is at least | é no mínimo |
| connected agent | agente conectado |
| agent key | chave de agente |
| self-registered | autorregistrado |
| not verified | não verificado |
| setup link | link de configuração |
| permissions | permissões |
| agent mode | modo do agente |
| Approve | Aprovar |
| Deny | Recusar |
| Disconnect | Desconectar |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/pt-BR.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/pt-BR.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Portuguese (Brazil) line at the top was written by an AI as well; corrections welcome.
