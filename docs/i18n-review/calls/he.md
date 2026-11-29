<p dir="rtl" lang="he">דוברי עברית? נשמח לעזרה בבדיקת התרגום לעברית של Cloudhal Studio.</p>

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Hebrew, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Hebrew has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Hebrew natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Hebrew: The terms are consistent overall: "entry" is רשומה everywhere except the three comment-settings keys, which use פריט. Other inconsistencies: "theme" (ערכת נושא vs ערכת עיצוב) and "MCP URL" vs "כתובת ה-MCP". The file speaks in gender-neutral plural imperatives or impersonal forms, but four keys slip into masculine-singular verbs.

It left these 9 for a person who speaks Hebrew to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#hebrew-he)):

| Key | Draft | Why it is open |
|---|---|---|
| `core:auth.setupDescription` | קישור ההגדרה שהוצג כש־Cloudhal הופעל או נפרס נפתח. החשבון שנוצר עכשיו הופך לבעלים; לאחר מכן ההרשמה נסגרת. | Meaning is kept ('sign-up closes afterwards' is intact), but the passive verb at the end ('...נפתח') is clumsy, and 'שנוצר' is ambiguous between 'was created' and 'is created'. 'הגדרה' alone can read as 'settings'; 'הגדרה ראשונית' makes clear it is the first-time setup. |
| `oauthConsent:scopes.sites` | {count, plural, one {הוא מגיע רק לאתר שאת/ה עובד/ת עליו.} two {הוא מגיע רק לשני האתרים שאת/ה עובד/ת עליהם.} other {הוא מגיע רק ל-# האתרים שאת/ה עובד/ת עליהם.}} | Meaning is correct ('only' is kept). Slash forms (את/ה עובד/ת) appear nowhere else in the file. The suggestion uses the plural that the file's imperatives use; a native reviewer may prefer a singular gender-neutral wording to match the rest of oauthConsent (שלך / התחלת). |
| `oauthConsent:description` | סוכן מבקש לעבוד ב-Studio הזה בשמך. כדאי לבדוק מה מותר לו לפני האישור. | 'כדאי' (it's advisable) is slightly softer than the EN imperative 'Check'. Minor. |
| `listings:contentList.ops.lte` | {kind, select, time {ב- או לפני} number {לכל היותר} other {לכל היותר}} | A dangling prefix 'ב- או לפני' (and 'ב- או אחרי' in ops.gte) is understandable but unusual in a dropdown; alternatives are 'לא אחרי' / 'לא לפני' or 'עד (כולל)' / 'החל מ'. Native choice. |
| `fields:operation.revert` | ביטול | ביטול is the standard word for the Cancel button, but this button reverts a finished field change (with a snapshot). A user may take it for 'close without action'. Also check revertedTitle (בוטל) and reverting (מבטלים…). |
| `fields:builder.running` | {count, plural, =0 {הרשומות מתעדכנות.} one {נשארה רשומה אחת לעדכון.} two {נשארו שתי רשומות לעדכון.} other {נשארו # רשומות לעדכון.}} המשיכו כאן, אחרת הוא יתחדש עם השינוי הבא. | 'יתחדש' reads as 'be renewed'; 'יימשך' / 'יחודש' better conveys 'resumes'. |
| `fields:dialog.keyHint` | השם שבו סוכנים וערכות עיצוב קוראים לשדה. lowerCamelCase, כמו startsAt; אי אפשר לערוך אחרי השמירה. | 'Theme' is ערכת עיצוב here and in fields:operation.themeWarning, but ערכת נושא in collections:create.keyHint, settings.namesDescription, settings.sortHint and structuredData.themeReminder. Unify. |
| `oauthConsent:who.thisComputerApp` | מחזיר אותך לאפליקציה במחשב הזה ({scheme}:) | The siblings who.sendsBack and who.thisComputer use the future tense (יחזיר); this one uses the present. Align. |
| `status:error.body` | לא ניתן היה להציג את הדף הזה. נסו שוב בעוד רגע. | This is the only key with דף for 'page'; elsewhere it is עמוד. Both are fine for the public, so this is optional. |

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

Studio coins a few terms; Hebrew should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Hebrew |
|---|---|
| collection | אוסף |
| entry | רשומה |
| field | שדה |
| listing fields | שדות רשימה |
| structured data | נתונים מובנים |
| expiry | תפוגה |
| Leave lists | יציאה מרשימות |
| Hide the page | הסתרת העמוד |
| Ended (collection rule) | הסתיימה (כלל האוסף) |
| is before | לפני |
| is on or before | ב- או לפני |
| is after | אחרי |
| is on or after | ב- או אחרי |
| is less than | קטן מ |
| is at most | לכל היותר |
| is greater than | גדול מ |
| is at least | לפחות |
| connected agent | סוכן מחובר |
| agent key | מפתח סוכן |
| self-registered | נרשם בעצמו |
| not verified | לא מאומת |
| setup link | קישור ההגדרה |
| permissions | הרשאות |
| agent mode | מצב הסוכן |
| Approve | אישור |
| Deny | דחייה |
| Disconnect | ניתוק |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/he.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/he.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Hebrew line at the top was written by an AI as well; corrections welcome.
