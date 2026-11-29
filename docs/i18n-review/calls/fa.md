<p dir="rtl" lang="fa">فارسی صحبت می‌کنید؟ در بازبینی ترجمهٔ فارسی Cloudhal Studio به ما کمک کنید.</p>

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Persian, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Persian has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Persian natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Persian: "entry" is split: 41 keys use ورودی (core list, collections, listings) and 25 use مطلب (almost all of the fields namespace, plus comment settings and two core errors); the findings align them to the majority ورودی, though a native reviewer may prefer مطلب everywhere (it reads more naturally) and then flip the whole set the other way. Also mixed: "theme" (قالب vs پوسته), "MCP URL" vs "نشانی MCP", "کلید عامل" vs "کلید agent", and a few keys slip from the file's formal شما register into informal تو.

It left these 10 for a person who speaks Persian to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#persian-fa)):

| Key | Draft | Why it is open |
|---|---|---|
| `connectedAgents:selfRegistered` | خودثبت‌شده، تأییدنشده | The negation is clear, but تأیید is also this file's word for Approve (oauthConsent:approve), so تأییدنشده can read as 'not approved' rather than 'identity not verified'. A native reviewer may prefer احرازنشده / هویت تأییدنشده; the same applies to oauthConsent:who.selfRegistered and the lookalike keys. |
| `connectedAgents:identifiedBy` | شناسایی‌شده با {host} | با reads as 'by means of / together with'; توسط makes clear that {host} is what identifies the app. The same applies to oauthConsent:who.fromHost. |
| `oauthConsent:scopes.offline` | متصل می‌ماند و دسترسی‌اش را خودش تمدید می‌کند، حداکثر ۹۰ روز، تا وقتی که اتصال لغو شود یا دسترسی شما تمام شود. | Meaning and the 90-day limit are correct. The number is written in Persian digits (۹۰), while every other hard-coded number in the file uses Western digits (4, 40, 10,080) and the registry formats fa with Western digits. Pick one convention. |
| `listings:contentList.ops.lte` | {kind, select, time {در یا پیش از} number {حداکثر} other {حداکثر}} | 'در یا پیش از' (and 'در یا پس از' in ops.gte) is understandable but stiff; a native reviewer might prefer 'تا (و شامل)' / 'از (و شامل)' or 'هم‌زمان یا پیش از'. The operators also have no verb (است), which may read oddly after 'فقط ورودی‌هایی که'. |
| `fields:operation.themeWarning` | پوسته‌هایی که entry.fields.{key} را مستقیم می‌خوانند، تا به‌روزرسانی آن را نشان نمی‌دهند. پوسته‌هایی که از entryFields استفاده می‌کنند کار می‌کنند. | 'Theme' is پوسته here and in fields:dialog.keyHint, but قالب in the collections keys and listings:structuredData.themeReminder. Also 'keep working' loses 'keep' (همچنان). |
| `fields:dialog.searchable` | در جست‌وجوی سایت بیاید | This is the only spelling جست‌وجو (elsewhere جستجو), and the subjunctive phrasing doesn't match the parallel toggles 'گنجاندن در فیدهای RSS' and 'گنجاندن در sitemap'. |
| `listings:expiry.graceHint` | این مدت پس از تاریخ صبر کنید تا ورودی پایان یابد. حداکثر 10,080 (یک هفته). | Read as an instruction for the user to wait, but it describes what the system does. |
| `listings:contentList.asc` | {kind, select, time {قدیمی‌ترین نخست} number {کوچک‌ترین نخست} other {کوچک‌ترین نخست}} | For dates that may be in the future (events), 'زودترین نخست' / 'دیرترین نخست' (earliest/latest) fits better than قدیمی‌ترین/جدیدترین (oldest/newest); the same applies to contentList.desc. Debatable. |
| `collections:create.singular` | هر ورودی چه نامیده می‌شود | As a field label, an indirect question without a question mark reads unfinished. Optional. |
| `fields:dialog.errors.key.pattern` | با حرف کوچک لاتین شروع کنید؛ فقط حرف و رقم، تا 40. | 'Lower-case letters' is حروف کوچک لاتین here and in errors.options.value, but حروف کوچک انگلیسی in collections:create.keyHint/keyInvalid. Choose one. |

Outside those strings, the pass left these for you as well:

- `analytics:bots.note`, `core:articleCorrections.emptyDescription`: مطلب translates *story* / post, not a collection entry.

Open term question:

- **fa**: *entry* is ورودی (the majority); مطلب may read more naturally. A reviewer may switch every key.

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

Studio coins a few terms; Persian should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Persian |
|---|---|
| collection | مجموعه |
| entry | ورودی |
| field | فیلد |
| listing fields | فیلدهای فهرست |
| structured data | داده‌های ساختاریافته |
| expiry | انقضا |
| Leave lists | خروج از فهرست‌ها |
| Hide the page | پنهان کردن صفحه |
| Ended (collection rule) | پایان‌یافته (قاعدهٔ مجموعه) |
| is before | پیش از |
| is on or before | در یا پیش از |
| is after | پس از |
| is on or after | در یا پس از |
| is less than | کمتر از |
| is at most | حداکثر |
| is greater than | بیشتر از |
| is at least | حداقل |
| connected agent | عامل متصل |
| agent key | کلید عامل |
| self-registered | خودثبت‌شده |
| not verified | تأییدنشده |
| setup link | پیوند راه‌اندازی |
| permissions | مجوزها |
| agent mode | حالت عامل |
| Approve | تأیید |
| Deny | رد |
| Disconnect | قطع اتصال |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/fa.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/fa.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Persian line at the top was written by an AI as well; corrections welcome.
