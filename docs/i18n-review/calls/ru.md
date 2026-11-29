> Говорите по-русски? Помогите нам проверить русский перевод Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Russian, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Russian has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Russian natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Russian: 'Verified' is rendered as both 'проверен' and 'подтверждён'; 'approve' is 'Разрешить' on the consent screen but 'одобрить'/'подтвердить' in connectedAgents hints; 'sitemap' left in English in one key while 'карта сайта' is used elsewhere.

It left these 5 for a person who speaks Russian to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#russian-ru)):

| Key | Draft | Why it is open |
|---|---|---|
| `core:account.access.featureHints.mcpOauth` | MCP-клиенты, зарегистрированные в этом Studio, входят на /mcp через OAuth; каждое подключение подтверждаете вы. | Uses 'подтверждаете' while connectedAgents uses 'одобряете' and the consent button is 'Разрешить'. Pick one verb for approving a connection. |
| `connectedAgents:identifiedBy` | Идентифицирован через {host} | 'через' reads as 'through'; 'Идентифицирован по {host}' or 'Подтверждён доменом {host}' may be clearer. Same in oauthConsent:who.fromHost. |
| `connectedAgents:setup.urlDescription` | Приложение открывает этот Studio в вашем браузере, вы входите и разрешаете, что ему можно делать. Копировать ключ не нужно. | 'разрешаете, что ему можно делать' is awkward; suggest 'вы входите и решаете, что ему можно делать' or 'разрешаете ему нужные действия'. |
| `oauthConsent:who.thisComputerApp` | Возвращает вас в приложение на этом компьютере ({scheme}:) | who.thisComputer uses future 'Вернёт'; align the two variants. |
| `status:reference` | Код обращения: {reference} | 'Код обращения' suggests a support-ticket number; for an error reference 'Код ошибки' or 'Идентификатор' may be more accurate. Native reviewer to decide. |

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

Studio coins a few terms; Russian should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Russian |
|---|---|
| collection | коллекция |
| entry | запись |
| field | поле |
| listing fields | поля списков |
| structured data | структурированные данные |
| expiry | истечение срока |
| Leave lists | Убрать из списков |
| Hide the page | Скрыть страницу |
| Ended (collection rule) | Завершено (правило коллекции) |
| is before | раньше |
| is on or before | не позже |
| is after | позже |
| is on or after | не раньше |
| is less than | меньше |
| is at most | не больше |
| is greater than | больше |
| is at least | не меньше |
| connected agent | подключённый агент |
| agent key | ключ агента |
| self-registered | зарегистрировался сам |
| not verified | не проверен |
| setup link | ссылка настройки |
| permissions | разрешения |
| agent mode | режим агента |
| Approve | Разрешить |
| Deny | Отклонить |
| Disconnect | Отключить |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/ru.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/ru.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Russian line at the top was written by an AI as well; corrections welcome.
