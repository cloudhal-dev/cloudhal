> क्या आप हिन्दी बोलते हैं? Cloudhal Studio के हिन्दी अनुवाद की समीक्षा में हमारी मदद करें।

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Hindi, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Hindi has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Hindi natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Hindi: collection is संग्रह in 38 keys but कलेक्शन in 8 (errors, tools, fields); entry is एंट्री in 45 keys but प्रविष्टि in 21 (all core/collections) — unified on the majority, though प्रविष्टि would pair better with संग्रह if a native reviewer prefers. approve mixes मंज़ूर/मंज़ूरी (button, majority) with स्वीकृत in 3 keys. Security strings (selfRegistered, lookalike, offline 90-day limit, never beyond your role, sign-up closes) are faithful.

It left these 8 for a person who speaks Hindi to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#hindi-hi)):

| Key | Draft | Why it is open |
|---|---|---|
| `oauthConsent:who.registered` | इस Studio में रजिस्टर्ड | Shown next to its counterpart 'स्वयं पंजीकृत, सत्यापित नहीं'. Using two different words (रजिस्टर्ड vs पंजीकृत) for the same idea weakens the contrast; consider 'इस Studio में पंजीकृत' (and the same in core:account.access.featureHints.mcpOauth). |
| `listings:contentList.ops.lte` | {kind, select, time {को या उससे पहले है} number {अधिकतम है} other {अधिकतम है}} | lt/gt use the postposition pattern (से कम है / से ज़्यादा है) while lte/gte use adverbs (अधिकतम है / कम से कम है). In the Field \| operator \| value row Hindi postpositions read before the value; a native reviewer should check the row reads naturally, e.g. 'से ज़्यादा नहीं है' / 'से कम नहीं है' for at most / at least. |
| `listings:contentList.ops.gte` | {kind, select, time {को या उसके बाद है} number {कम से कम है} other {कम से कम है}} | See ops.lte: mixed adverb/postposition patterns across the operator set. |
| `listings:contentList.asc` | {kind, select, time {सबसे पुराने पहले} number {सबसे छोटे पहले} other {सबसे छोटे पहले}} | 'Earliest first' for dates that may be in the future (events) reads oddly as सबसे पुराने (oldest). Consider 'सबसे पहले की तारीख़ पहले' or 'सबसे शुरुआती पहले'. |
| `listings:expiry.past` | {count, plural, =0 {अभी कोई प्रकाशित एंट्री इसके पार नहीं गई है।} one {# प्रकाशित एंट्री पहले ही इसके पार जा चुकी है।} other {# प्रकाशित एंट्री पहले ही इसके पार जा चुकी हैं।}} | इसके पार जाना (cross over it) is literal; 'जिनकी तारीख़ बीत चुकी है' would read more naturally. |
| `collections:icons.megaphone` | लाउडस्पीकर | The icon is a megaphone; मेगाफ़ोन (or भोंपू) is closer than लाउडस्पीकर. |
| `connectedAgents:setup.needsPublicUrl` | Claude.ai और ChatGPT अपने सर्वर से जुड़ते हैं, जो {url} तक नहीं पहुँच सकते। Studio को --base-url के साथ किसी सार्वजनिक https:// पते पर चलाएँ, या इसी कंप्यूटर के किसी ऐप का उपयोग करें, जैसे Claude Code या Codex। | EN means start Studio with --base-url set to a public address; the draft reads as running Studio at that address. Suggest 'Studio को --base-url किसी सार्वजनिक https:// पते पर सेट करके शुरू करें'. |
| `listings:structuredData.type` | टाइप | Structured-data keys use टाइप while field types use प्रकार (11 keys). They are different concepts, so this may be deliberate; a reviewer may prefer प्रकार throughout. |

Outside those strings, the pass left these for you as well:

- `core:taxonomy.state.internalHint`, `core:governance.visibility.description.internal`, `.public`: प्रविष्टि means a *sitemap entry* here, not a collection entry.

Open term question:

- **hi**: *entry* is एंट्री and *collection* संग्रह (the majority forms); प्रविष्टि would pair better with संग्रह. A reviewer may switch every key.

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

Studio coins a few terms; Hindi should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Hindi |
|---|---|
| collection | संग्रह |
| entry | एंट्री |
| field | फ़ील्ड |
| listing fields | लिस्टिंग फ़ील्ड |
| structured data | स्ट्रक्चर्ड डेटा |
| expiry | समाप्ति |
| Leave lists | सूचियों से हटाएँ |
| Hide the page | पेज छिपाएँ |
| Ended (collection rule) | ख़त्म हुई (संग्रह का नियम) |
| is before | से पहले है |
| is on or before | को या उससे पहले है |
| is after | के बाद है |
| is on or after | को या उसके बाद है |
| is less than | से कम है |
| is at most | अधिकतम है |
| is greater than | से ज़्यादा है |
| is at least | कम से कम है |
| connected agent | कनेक्ट किए गए एजेंट |
| agent key | एजेंट कुंजी |
| self-registered | स्वयं पंजीकृत |
| not verified | सत्यापित नहीं |
| setup link | सेटअप लिंक |
| permissions | अनुमतियां |
| agent mode | एजेंट मोड |
| Approve | मंज़ूर करें |
| Deny | अस्वीकार करें |
| Disconnect | डिस्कनेक्ट करें |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/hi.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/hi.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Hindi line at the top was written by an AI as well; corrections welcome.
