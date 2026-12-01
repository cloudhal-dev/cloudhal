> 你会说中文吗？欢迎帮助我们审校 Cloudhal Studio 的简体中文翻译。

Cloudhal Studio, the admin app of [Cloudhal](https://github.com/cloudhal-dev/cloudhal) (an open-source site platform for people and AI agents), speaks Chinese (Simplified), but only through a machine translation: an AI drafted it, and a second AI pass translated it back into English and fixed clear errors (November 2026, #112). Nobody who speaks Chinese (Simplified) has checked it yet, and Studio's language menu says so ("Machine translated"). We are looking for people who speak Chinese (Simplified) natively to review it, so that it reads the way a person would write it.

## What to review

Start with the 494 strings the QA pass read: collections, custom fields, listings, connected agents, the agent consent screen and the site status pages. The security wording there matters most: the consent screen and the identity labels must say exactly what the English says ("not verified", "Approve only if *you* …", "never beyond your role").

What the QA pass found in Chinese (Simplified): "agent" is split: 智能体 in core, collections, connectedAgents, listings and every other Studio catalog (zh-Hans.ts has 154 x 智能体, 0 x 代理), but the fields and oauthConsent drafts use 代理 (10 keys), including the agent-mode legend; those are flagged. Other coined terms are consistent; status:* correctly uses 您 and 网站 for the public.

It left these 4 for a person who speaks Chinese (Simplified) to decide ([the full table, with suggested wordings](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/qa-2026-11.md#chinese-simplified-zh-hans)):

| Key | Draft | Why it is open |
|---|---|---|
| `collections:settings.description` | 此集合如何命名、条目位于何处，以及由什么列出它们。 | 由什么列出它们 is a literal rendering of "what lists them" and reads awkwardly; the section means where the entries are listed (feeds, sitemap). |
| `fields:types.select` | 选项 | The field type "Choice" is rendered 选项, the same word as fields:dialog.options ("Options") inside the same dialog. 单选/多选 or 选择 would separate the type from its option list. |
| `listings:structuredData.richResults` | 在 Google 的 Rich Results Test 中测试 | Google's Chinese UI calls the tool 富媒体搜索结果测试; keeping the English name is acceptable as a product name but the localized one is what Chinese users see. |
| `build:chat.playgroundHint` | “用 AI 构建”依赖 Workers AI，而演练场不提供它。将 Cloudhal 部署到你的 Cloudflare 账户即可使用。 | 演练场 is used here, while zh-Hans.ts core (playground.*) keeps "playground" in English; pick one rendering for the playground across Studio. |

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

Studio coins a few terms; Chinese (Simplified) should use one word for each, everywhere. The current ones (change a term only for every string at once, and say so here first):

| English | Chinese (Simplified) |
|---|---|
| collection | 集合 |
| entry | 条目 |
| field | 字段 |
| listing fields | 列表字段 |
| structured data | 结构化数据 |
| expiry | 到期 |
| Leave lists | 移出列表 |
| Hide the page | 隐藏页面 |
| Ended (collection rule) | 已结束（集合规则） |
| is before | 早于 |
| is on or before | 不晚于 |
| is after | 晚于 |
| is on or after | 不早于 |
| is less than | 小于 |
| is at most | 不大于 |
| is greater than | 大于 |
| is at least | 不小于 |
| connected agent | 已连接的智能体 |
| agent key | 智能体密钥 |
| self-registered | 自行注册 |
| not verified | 未经验证 |
| setup link | 设置链接 |
| permissions | 权限 |
| agent mode | 智能体模式 |
| Approve | 批准 |
| Deny | 拒绝 |
| Disconnect | 断开连接 |

Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO. All languages side by side: [glossary.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary.csv); for Weblate: [glossary/zh-Hans.csv](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/i18n-review/glossary/zh-Hans.csv); the rules: [§6 of the translation guide](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/translations-weblate.md#6-glossary-of-coined-terms).

The Chinese (Simplified) line at the top was written by an AI as well; corrections welcome.
