> ¿Hablas español? Ayúdanos a revisar la traducción al español de Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Spanish, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Spanish has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Spanish natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Spanish: The coined terms are consistent and the tú register is used throughout Studio. Two mild clashes: 'entrada' (entry) also renders 'blog post' ('entrada de blog'), and ended is 'Finalizada'/'finalizó' in the badge but 'ha terminado' in listings:expiry.action.

It left these 7 for a person who speaks Spanish to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#spanish-es)):

| Key | Draft | Why it is open |
|---|---|---|
| `listings:structuredData.description` | Describe cada entrada a los motores de búsqueda como evento, empleo, producto o receta, a partir de sus campos. Sin tipo, las entradas se describen como entradas de blog. | 'entrada' is the coined term for entry, so 'las entradas se describen como entradas de blog' is circular. Consider 'artículo de blog' (or 'publicación de blog') for blog post here and in structuredData.none, issues.required_value_missing, issues.too_large and issues.no_preset. |
| `status:notPublished.body` | Este sitio aún no está publicado. Vuelve pronto. | All status:* bodies (notPublished, maintenance 'tu paciencia', comingSoon, unavailable 'Inténtalo', error, previewExpired 'Pide') use tú, and these pages are read by the public. The brief asks for a neutral public register. A reviewer should decide whether tú is fine for es or whether to use impersonal or usted forms ('Vuelva pronto', 'Gracias por su paciencia', 'Inténtelo de nuevo'). |
| `status:backBy` | Volvemos el {time} | EN 'Back by {time}' gives a time by which the site will be back. 'el {time}' only works if {time} is a bare date. If it includes a time of day, consider 'Volveremos hacia {time}' or 'Disponible de nuevo: {time}'. |
| `oauthConsent:description` | Un agente pide trabajar en este Studio por ti. Revisa lo que puede hacer antes de aprobar. | 'por ti' can mean 'instead of you'. 'en tu nombre' is unambiguous: 'Un agente pide trabajar en este Studio en tu nombre.' |
| `connectedAgents:allTitle` | Agentes conectados de todos | Reads unfinished. 'Agentes conectados de todos los miembros' matches the description ('Las conexiones de cada miembro'). |
| `collections:create.addressHint` | Las entradas viven en este prefijo seguido de su slug. | 'viven' is a literal calque (also in collections:settings.description and settings.addressDescription). 'Las entradas se publican bajo este prefijo seguido de su slug' or 'se encuentran en' reads more naturally. |
| `oauthConsent:who.lookalike` | El nombre parece {client}, pero cualquiera puede registrar un cliente con cualquier nombre. Aprueba solo si iniciaste tú esta conexión desde {client} y la dirección a la que te devuelve, indicada arriba, es la que usa. | Meaning and both restrictions are kept. 'El nombre se parece a {client}' is more natural than 'parece {client}'. Optionally use 'la que usa {client}' to make clear whose address is meant. |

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

Studio coins a few terms; Spanish should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Spanish |
|---|---|
| collection | colección |
| entry | entrada |
| field | campo |
| listing fields | campos de listado |
| structured data | datos estructurados |
| expiry | caducidad |
| Leave lists | Salir de las listas |
| Hide the page | Ocultar la página |
| Ended (collection rule) | Finalizada (regla de la colección) |
| is before | es anterior a |
| is on or before | es igual o anterior a |
| is after | es posterior a |
| is on or after | es igual o posterior a |
| is less than | es menor que |
| is at most | es como máximo |
| is greater than | es mayor que |
| is at least | es como mínimo |
| connected agent | agente conectado |
| agent key | clave de agente |
| self-registered | autorregistrado |
| not verified | sin verificar |
| setup link | enlace de configuración |
| permissions | permisos |
| agent mode | modo del agente |
| Approve | aprobar |
| Deny | rechazar |
| Disconnect | desconectar |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/es.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/es.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Spanish line at the top was written by an AI as well; corrections welcome.
