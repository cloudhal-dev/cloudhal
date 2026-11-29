<p dir="rtl" lang="ar">هل تتحدث العربية؟ ساعدنا في مراجعة الترجمة العربية لـ Cloudhal Studio.</p>

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Arabic, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Arabic has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Arabic natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Arabic: Core terms are consistent and the security strings are faithful (غير مُتحقَّق منه, أي أحد ... بأي اسم, وافق فقط إذا, 90 يومًا على الأكثر, لا يتجاوز دورك أبدًا, يُغلق التسجيل). Inconsistencies: entry becomes عنصر in three comment keys, theme alternates السمات/القوالب, computer alternates الحاسوب/الكمبيوتر, deploy alternates وزّع/انشر.

It left these 6 for a person who speaks Arabic to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#arabic-ar)):

| Key | Draft | Why it is open |
|---|---|---|
| `build:chat.playgroundHint` | تعمل ميزة «ابنِ بالذكاء الاصطناعي» على Workers AI، وهو غير متاح في بيئة التجربة. انشر Cloudhal على حسابك في Cloudflare لاستخدامها. | deploy is وزّع in errors.api.gates_unsupported and listings:expiry.gatesUnsupported, while publish is نشر everywhere; 'انشر Cloudhal' can read as publish. Consider 'وزّع Cloudhal على حسابك في Cloudflare' (also 'عند تشغيل Cloudhal أو نشره' in core:auth.setupDescription). |
| `status:notPublished.body` | لم يُنشر هذا الموقع بعد. عُد للزيارة قريبًا. | Public status pages address an unknown visitor; the masculine singular imperative عُد is common but a neutral 'يُرجى العودة قريبًا' avoids gendering. Same for status:comingSoon.body. |
| `status:maintenance.body` | هذا الموقع قيد الصيانة. شكرًا لصبرك. | For the public page, 'شكرًا لصبركم' or 'نشكركم على صبركم' is the usual neutral form. |
| `connectedAgents:emptyDescription` | أضف عنوان MCP URL لهذا الـStudio إلى Claude أو ChatGPT أو Cursor أو VS Code. توافق على كل اتصال هنا. | 'عنوان MCP URL' doubles 'address'; setup.url says 'MCP URL' and setup.description 'عنوان MCP'. Pick one form (e.g. 'عنوان MCP URL' everywhere or 'MCP URL'). |
| `fields:dialog.errors.options.value` | تستخدم القيم أحرفًا لاتينية صغيرة وأرقامًا وشرطات. | hyphens are واصلات in collections:create.keyHint/keyInvalid but شرطات here; also 'أحرف إنجليزية' there vs 'أحرف لاتينية' here. |
| `connectedAgents:setup.needsPublicUrl` | يتصل Claude.ai وChatGPT من خوادمهما الخاصة، التي لا يمكنها الوصول إلى {url}. شغّل Studio مع --base-url مضبوطًا على عنوان https:// عام، أو استخدم تطبيقًا على هذا الكمبيوتر مثل Claude Code أو Codex. | Uses الكمبيوتر while the consent screen uses الحاسوب; harmonise if one is chosen for the whole UI. |

Outside those strings, the pass left these for you as well:

- `core:publishing.pendingKind` (the `other` branch): عنصر / פריט translate English *item*, not *entry*.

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

Studio coins a few terms; Arabic should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Arabic |
|---|---|
| collection | المجموعة |
| entry | الإدخال |
| field | الحقل |
| listing fields | حقول القوائم |
| structured data | البيانات المنظمة |
| expiry | الانتهاء |
| Leave lists | الخروج من القوائم |
| Hide the page | إخفاء الصفحة |
| Ended (collection rule) | انتهى (قاعدة المجموعة) |
| is before | قبل |
| is on or before | في أو قبل |
| is after | بعد |
| is on or after | في أو بعد |
| is less than | أقل من |
| is at most | على الأكثر |
| is greater than | أكثر من |
| is at least | على الأقل |
| connected agent | الوكلاء المتصلون |
| agent key | مفتاح وكيل |
| self-registered | مسجّل ذاتيًا |
| not verified | غير مُتحقَّق منه |
| setup link | رابط الإعداد |
| permissions | الأذونات |
| agent mode | وضع الوكيل |
| Approve | موافقة |
| Deny | رفض |
| Disconnect | اقطع الاتصال |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/ar.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/ar.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Arabic line at the top was written by an AI as well; corrections welcome.
