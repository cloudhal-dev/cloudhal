> Розмовляєте українською? Допоможіть нам перевірити український переклад Cloudhal Studio.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Ukrainian, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Ukrainian has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Ukrainian natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Ukrainian: 'Connect' is mostly 'під'єднати' but 'підключити' appears in oauthConsent:titleFrom, who.lookalike and setup.needsPublicUrl; 'verified' is both 'перевірений' and 'підтверджений'; 'approve' is 'Дозволити' on the consent screen but 'схвалити' in connectedAgents and one consent string; 'content' is both 'вміст' and 'контент'.

It left these 7 for a person who speaks Ukrainian to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#ukrainian-uk)):

| Key | Draft | Why it is open |
|---|---|---|
| `connectedAgents:setup.needsPublicUrl` | Claude.ai і ChatGPT підключаються зі своїх серверів, які не можуть дістатися до {url}. Запустіть Studio з --base-url, що вказує на публічну адресу https://, або скористайтеся застосунком на цьому комп'ютері, як-от Claude Code чи Codex. | File-wide verb is 'під'єднуватися'; suggest 'під'єднуються'. |
| `core:account.access.featureHints.mcpOauth` | MCP-клієнти, зареєстровані в цьому Studio, входять на /mcp через OAuth; кожне під'єднання підтверджуєте ви. | 'підтверджуєте' vs 'схвалюєте' in connectedAgents and 'Дозволити' on the consent button; pick one verb. |
| `connectedAgents:setup.urlDescription` | Застосунок відкриває цей Studio у вашому браузері, ви входите й схвалюєте, що йому можна робити. Копіювати ключ не потрібно. | 'схвалюєте, що йому можна робити' is slightly awkward; suggest 'вирішуєте, що йому можна робити'. |
| `core:errors.api.field_change_needs_operation` | Ця зміна зачепить збережені значення. Перейменуйте, змініть тип або видаліть поле через його меню. | 'зачепить' is colloquial; 'вплине на збережені значення' is more neutral. |
| `core:overview.recentContent` | Нещодавній вміст | 'вміст' here and in 'Список вмісту', but 'контент' in collections:description and create.description; choose one. |
| `oauthConsent:who.thisComputerApp` | Повертає вас до застосунку на цьому комп’ютері ({scheme}:) | who.thisComputer uses future 'Поверне … у'; align tense and preposition. |
| `status:reference` | Код звернення: {reference} | 'Код звернення' suggests a support-ticket number; 'Код помилки' or 'Ідентифікатор' may fit an error reference better. |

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

Studio coins a few terms; Ukrainian should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Ukrainian |
|---|---|
| collection | колекція |
| entry | запис |
| field | поле |
| listing fields | поля списків |
| structured data | структуровані дані |
| expiry | закінчення терміну |
| Leave lists | Прибрати зі списків |
| Hide the page | Сховати сторінку |
| Ended (collection rule) | Завершено (правило колекції) |
| is before | раніше |
| is on or before | не пізніше |
| is after | пізніше |
| is on or after | не раніше |
| is less than | менше |
| is at most | не більше |
| is greater than | більше |
| is at least | не менше |
| connected agent | під'єднаний агент |
| agent key | ключ агента |
| self-registered | зареєструвався сам |
| not verified | не перевірений |
| setup link | посилання для налаштування |
| permissions | дозволи |
| agent mode | режим агента |
| Approve | Дозволити |
| Deny | Відхилити |
| Disconnect | Від'єднати |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/uk.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/uk.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Ukrainian line at the top was written by an AI as well; corrections welcome.
