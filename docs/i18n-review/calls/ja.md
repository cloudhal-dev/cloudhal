> 日本語を話す方へ：Cloudhal Studio の日本語訳のレビューにご協力ください。

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Japanese, but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Japanese has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Japanese natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Japanese: Coined terms are consistent across all keys (エントリー, リスト用フィールド, 有効期限, エージェントキー, 承認/拒否, 接続を解除); Studio lists use 一覧 and site lists リスト, and the two expiry actions (リストから外す / ページを非表示にする) are clearly distinct. Register is uniformly です/ます; only minor punctuation mixing (ASCII vs full-width colons and parentheses).

It left these 5 for a person who speaks Japanese to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#japanese-ja)):

| Key | Draft | Why it is open |
|---|---|---|
| `connectedAgents:disconnectedDescription` | {client} はこの Studio で作業できなくなりました。再び接続を求めてきた場合は、改めて判断します。 | Subject is dropped; adding あなたが makes clear it is the user who decides again, not the system or the client. |
| `collections:settings.listing` | 公開設定 | 公開設定 reads like publish/visibility settings; the section is about where entries are listed (feeds, sitemap). 掲載 or 一覧表示 would be closer. |
| `collections:icons.users` | ユーザー | EN is "People" (an icon for team/people collections); ユーザー means app users. 人物 or 人 is closer. |
| `oauthConsent:who.thisComputerApp` | このコンピューターのアプリに戻ります ({scheme}:) | Sibling key who.thisComputer says このコンピューター上のアプリ; align wording and use full-width parentheses like the rest of the file. |
| `status:backBy` | {time} に再開予定 | "Back by" is a deadline (no later than); に states an exact time. までに keeps the by-meaning. |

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

Studio coins a few terms; Japanese should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Japanese |
|---|---|
| collection | コレクション |
| entry | エントリー |
| field | フィールド |
| listing fields | リスト用フィールド |
| structured data | 構造化データ |
| expiry | 有効期限 |
| Leave lists | リストから外す |
| Hide the page | ページを非表示にする |
| Ended (collection rule) | 終了（コレクションのルール） |
| is before | より前 |
| is on or before | 以前 |
| is after | より後 |
| is on or after | 以降 |
| is less than | より小さい |
| is at most | 以下 |
| is greater than | より大きい |
| is at least | 以上 |
| connected agent | 接続済みのエージェント |
| agent key | エージェントキー |
| self-registered | 自己登録 |
| not verified | 未確認 |
| setup link | セットアップリンク |
| permissions | 権限 |
| agent mode | エージェントモード |
| Approve | 承認 |
| Deny | 拒否 |
| Disconnect | 接続を解除 |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/ja.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/ja.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Japanese line at the top was written by an AI as well; corrections welcome.
