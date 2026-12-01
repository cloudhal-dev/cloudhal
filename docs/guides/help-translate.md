# Help translate Cloudhal

Cloudhal Studio speaks 20 languages, but only English and Turkish have been checked by people who speak them. The other 18 are machine translations, and Studio says so in its language menu. If you speak one of them, you can make it read the way a person would write it.

## Where each language stands

| Language | State |
|---|---|
| English (`en`) | The source |
| Turkish (`tr`) | Reviewed |
| German (`de`), Spanish (`es`), French (`fr`), Italian (`it`), Portuguese (Brazil) (`pt-BR`), Dutch (`nl`), Polish (`pl`), Swedish (`sv`), Russian (`ru`), Ukrainian (`uk`), Japanese (`ja`), Korean (`ko`), Chinese (Simplified) (`zh-Hans`), Hindi (`hi`), Indonesian (`id`), Arabic (`ar`), Persian (`fa`), Hebrew (`he`) | Machine translated, waiting for review |

Each machine translation was drafted by an AI and then checked by a second AI pass that translated it back into English and fixed clear errors (November 2026, [the QA report](../i18n-review/qa-2026-11.md); Swedish, added in December 2026, got the same two passes over its whole catalog). That pass is not a review: it cannot tell whether the words sound natural.

## What reviewing takes

- **A first pass of about 3,500 words**: the 494 strings the QA pass read (collections, custom fields, listings, connected agents, the agent consent screen and the site status pages), plus your language's open items in the QA report. A few hours, in as many sittings as you like.
- **The whole catalog is about 30,000 words** (5,429 strings). A language counts as reviewed when people have approved all of it, so several reviewers can share a language, each taking a few areas.
- You need to speak the language natively or near it, and to know how software in your language usually talks to people (formal or informal, how buttons are worded). You do not need to code.

## How to review

**On Weblate.** Cloudhal's translations are on [Hosted Weblate](https://hosted.weblate.org/engage/cloudhal/), the libre translation platform; the language menu in Studio links there too.

1. Sign in to Hosted Weblate (a GitHub account works) and open the Cloudhal project.
2. Pick your language. Every string is *Waiting for review*: a machine wrote it and nobody has checked it yet.
3. Read each string against the English and its note. Fix what reads wrong; keep every `{argument}` as it is, and give counts every plural form your language has (Weblate checks this).
4. Use the project glossary for Studio's coined terms (*collection*, *entry*, *agent key*, …), so one word means one thing everywhere. To change a term, say so in your language's issue first: it changes in every string at once.
5. To approve strings, ask for the reviewer role for your language in its "help wanted" issue on GitHub. A reviewer approves strings; when every string of a language is approved, it is marked reviewed in Studio, and the language menu stops calling it machine translated.

**In the repository**, if you prefer Git: follow [§7 of the translation guide](translations-weblate.md#7-reviewing-your-language) (export, edit the JSON, `pnpm i18n:import`, a pull request).

## Your language's issue

Each machine-translated language has a "help wanted" issue on GitHub, labeled with the language, listing what the QA pass left for a person to decide. Say there that you are reviewing, so two people do not take the same area, and ask questions there.

## What to read

- [The glossary of coined terms](translations-weblate.md#6-glossary-of-coined-terms), also as a spreadsheet: [glossary.csv](../i18n-review/glossary.csv).
- Your language's section of [the QA report](../i18n-review/qa-2026-11.md): what was fixed and what was left for you.
- The general rules: product names stay as they are (Cloudhal, Studio, MCP, Snapshot, Release); one register per language; Hebrew uses gender-neutral forms; the site status pages are read by the public, so they use a neutral public register.

Thank you. Every reviewed language is one more group of people who can run a site in their own words.
