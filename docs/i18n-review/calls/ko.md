> 한국어를 하시나요? Cloudhal Studio의 한국어 번역 검토를 도와주세요.

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Korean, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Korean has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Korean natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Korean: Coined terms are consistent (항목, 목록 필드, 만료, 에이전트 키, 승인/거부, 연결 해제); the expiry actions 목록에서 제외 / 페이지 숨기기 are distinct. The main problem is register: Studio's Korean catalogs use 해요체 (ko.ts about 750 해요 vs 80 합니다 lines; every other lazy namespace is 해요), but the collections, connectedAgents, fields and oauthConsent drafts and several core:errors.api keys use 합니다체, so they are flagged one by one. status:* (public pages) correctly stays in 합니다/해 주세요.

It left these 4 for a person who speaks Korean to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#korean-ko)):

| Key | Draft | Why it is open |
|---|---|---|
| `core:auth.setupDescription` | Cloudhal을 시작하거나 배포할 때 표시된 설정 링크를 열었어요. 지금 만드는 계정이 소유자가 되며, 그 후에는 가입이 닫혀요. | Meaning and the closure condition are intact; 가입이 마감돼요 is the more idiomatic way to say sign-up closes. |
| `listings:contentList.ops.lt` | {kind, select, time {이전} number {미만} other {미만}} | In Korean convention 이전/이후 can be read as including the reference date (like 이하/이상). The sibling 당일 또는 이전 makes the contrast visible, but 전 / 후 (e.g. "…보다 전") would be unambiguous for the strict operators. Same for ops.gt (이후). |
| `listings:contentList.ops.gt` | {kind, select, time {이후} number {초과} other {초과}} | See ops.lt: 이후 may be read as on-or-after; consider 후. |
| `status:backBy` | {time}에 다시 시작합니다 | "Back by" is a deadline (no later than); 에 states an exact time. 까지 keeps the by-meaning. |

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

Studio coins a few terms; Korean should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Korean |
|---|---|
| collection | 컬렉션 |
| entry | 항목 |
| field | 필드 |
| listing fields | 목록 필드 |
| structured data | 구조화된 데이터 |
| expiry | 만료 |
| Leave lists | 목록에서 제외 |
| Hide the page | 페이지 숨기기 |
| Ended (collection rule) | 종료됨(컬렉션 규칙) |
| is before | 이전 |
| is on or before | 당일 또는 이전 |
| is after | 이후 |
| is on or after | 당일 또는 이후 |
| is less than | 미만 |
| is at most | 이하 |
| is greater than | 초과 |
| is at least | 이상 |
| connected agent | 연결된 에이전트 |
| agent key | 에이전트 키 |
| self-registered | 자체 등록됨 |
| not verified | 확인되지 않음 |
| setup link | 설정 링크 |
| permissions | 권한 |
| agent mode | 에이전트 모드 |
| Approve | 승인 |
| Deny | 거부 |
| Disconnect | 연결 해제 |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/ko.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/ko.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Korean line at the top was written by an AI as well; corrections welcome.
