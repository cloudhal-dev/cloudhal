> Mówisz po polsku? Pomóż nam sprawdzić polskie tłumaczenie Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Polish, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Polish has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Polish natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Polish: Terms are consistent overall. Plural of agent varies: 'agenci' in most keys but 'Połączone agenty' in connectedAgents titles; expiry appears as both 'wygaśnięcie' and 'wygasanie' (ended.reason).

It left these 16 for a person who speaks Polish to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#polish-pl)):

| Key | Draft | Why it is open |
|---|---|---|
| `core:auth.setupDescription` | Otwarto link konfiguracyjny wyświetlony przy uruchomieniu lub wdrożeniu Cloudhal. Konto, które teraz utworzysz, stanie się właścicielem; potem rejestracja zostanie zamknięta. | Meaning and the 'sign-up closes' condition are kept. Impersonal 'Otwarto' (chosen to avoid gender) mixes with the informal 'utworzysz'; a reviewer may prefer 'Ten link konfiguracyjny został wyświetlony…'/'Otwierasz link…'. |
| `connectedAgents:title` | Połączone agenty | Most keys use the personal plural 'agenci' (collections:create.description, fields:builder.description, fields:dialog.keyHint). Decide on one plural; 'Połączeni agenci' would match the rest of the file. Same for connectedAgents:allTitle. |
| `connectedAgents:allTitle` | Połączone agenty wszystkich | Awkward; suggest 'Połączone agenty wszystkich członków' (or 'Połączeni agenci wszystkich członków'). |
| `connectedAgents:allDescription` | Połączenia każdego członka. Odłączenie jednego natychmiast je kończy; jego członek może połączyć je ponownie. | 'jego członek' is unclear; suggest 'członek, do którego należy, może połączyć je ponownie'. |
| `connectedAgents:setup.needsDcr` | {client} rejestruje się sam (dynamiczna rejestracja klientów), a ta jest na tym serwerze wyłączona. Poproś jego operatora o ponowne włączenie CLOUDHAL_MCP_DCR albo użyj klucza agenta. | 'jego operatora' can be read as the client's operator; EN means the server's. Suggest 'Poproś operatora serwera o ponowne włączenie…' (ru/uk drafts say that). |
| `connectedAgents:setup.tabs.key` | Kluczem agenta | Tab label reads clipped; suggest 'Za pomocą klucza agenta' or 'Z kluczem agenta'. |
| `oauthConsent:description` | Agent prosi o pracę w tym Studio w twoim imieniu. Sprawdź, co może robić, zanim zatwierdzisz. | 'prosi o pracę' sounds like applying for a job; suggest 'Agent prosi o zgodę na pracę w tym Studio w twoim imieniu.' |
| `oauthConsent:who.lookalike` | Nazwa wygląda jak {client}, ale każdy może zarejestrować klienta pod dowolną nazwą. Zatwierdź tylko, jeśli to ty rozpocząłeś to połączenie z {client}, a adres powrotu pokazany powyżej jest tym, którego używa. | Meaning and restriction are kept. 'rozpocząłeś' is masculine-only; a reviewer may want a gender-neutral form, e.g. 'jeśli to połączenie zostało rozpoczęte przez ciebie z {client}'. |
| `oauthConsent:who.stepUp` | Ten agent jest już połączony i prosi o więcej. To, co może dziś robić, jest zaznaczone. | 'dziś' is literal; 'obecnie' / 'teraz' reads more naturally for EN 'today' (= currently). |
| `oauthConsent:who.thisComputerApp` | Odsyła cię do aplikacji na tym komputerze ({scheme}:) | who.thisComputer uses future 'Odeśle'; align the two variants. |
| `fields:dialog.keySaved` | Zapisane klucze zmienia się tylko przez Zmień nazwę. | Button name should be quoted: 'przez „Zmień nazwę”'. |
| `fields:dialog.requiredHint` | Wpisy w recenzji lub opublikowane potrzebują wartości. Szkice zapisują się bez niej. | 'w recenzji' is unusual for a workflow state; consider 'oczekujące na przegląd' / 'w przeglądzie' matching the Studio status name. |
| `listings:ended.reason` | {action, select, unlist {Ten wpis zakończył się {time} (czas: {zone}) zgodnie z regułą wygasania kolekcji dla pola „{field}”. Nadal jest opublikowany, a jego strona zostaje pod swoim adresem, ale zniknął z list, kanałów, mapy witryny i wyszukiwania.} hide {Ten wpis zakończył się {time} (czas: {zone}) zgodnie z regułą wygasania kolekcji dla pola „{field}”. Nadal jest opublikowany, ale jego strona odpowiada „nie znaleziono” i zniknął ze wszystkich list, kanałów i wyszukiwania.} other {Ten wpis zakończył się {time} (czas: {zone}) zgodnie z regułą wygasania kolekcji dla pola „{field}”.}} | Uses 'reguła wygasania' while expiry is 'wygaśnięcie' elsewhere; acceptable but a reviewer may align ('reguła wygaśnięcia kolekcji'). |
| `listings:structuredData.previewDescription` | Co strona tego wpisu emituje przy zapisanych ustawieniach. | 'emituje' is a calque; 'generuje' / 'zwraca' is more natural. Same in structuredData.noDocument. |
| `status:builtWith` | Stworzone z Cloudhal | 'Stworzone z' can read as 'made of'; suggest 'Stworzono w Cloudhal' or 'Zbudowano za pomocą Cloudhal'. |
| `status:notPublished.body` | Ta strona nie została jeszcze opublikowana. Zajrzyj wkrótce. | Status pages use informal 'Zajrzyj'/'Spróbuj' (common in Polish web copy, so not flagged as a fix); a reviewer may prefer an impersonal public form ('Zapraszamy wkrótce'). Also uses 'strona' while Studio uses 'witryna' (fine for the public). |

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

Studio coins a few terms; Polish should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Polish |
|---|---|
| collection | kolekcja |
| entry | wpis |
| field | pole |
| listing fields | pola list |
| structured data | dane strukturalne |
| expiry | wygaśnięcie |
| Leave lists | Usuń z list |
| Hide the page | Ukryj stronę |
| Ended (collection rule) | Zakończone (reguła kolekcji) |
| is before | jest przed |
| is on or before | jest nie później niż |
| is after | jest po |
| is on or after | jest nie wcześniej niż |
| is less than | jest mniejsze niż |
| is at most | wynosi najwyżej |
| is greater than | jest większe niż |
| is at least | wynosi co najmniej |
| connected agent | połączony agent |
| agent key | klucz agenta |
| self-registered | zarejestrowany samodzielnie |
| not verified | niezweryfikowany |
| setup link | link konfiguracyjny |
| permissions | uprawnienia |
| agent mode | tryb agenta |
| Approve | Zatwierdź |
| Deny | Odrzuć |
| Disconnect | Odłącz |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/pl.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/pl.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Polish line at the top was written by an AI as well; corrections welcome.
