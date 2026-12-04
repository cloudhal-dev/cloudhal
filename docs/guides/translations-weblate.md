# Translations on Hosted Weblate: the owner's steps

Studio's translations move to **Hosted Weblate on the Libre plan** (ADR-0034, decisions of 2026-10-18). Agents prepare everything in the repo but **never create accounts or apply on your behalf**. This page lists what only you can do.

What the Libre plan is, from https://weblate.org/en/hosting/:
- free hosting for **public** projects;
- set up from https://hosted.weblate.org/hosting/;
- the same limits as the 160k plan: **160,000 hosted strings**, counted as source strings × (languages + 1), with unlimited projects, components and translators.

Studio has 5,429 message keys (December 2026) and 19 languages besides English (`apps/studio/src/i18n/locales.ts`), so all of them together are about 108,600 hosted strings (5,429 × 20), within the limit.

## 1. Account and project (you)

Done 2026-11-29: the project is **https://hosted.weblate.org/projects/cloudhal/** (engage page https://hosted.weblate.org/engage/cloudhal/), with reviews on and the Apache-2.0 licence. It runs on Weblate's 14-day trial until the Libre approval, which is requested once the components (§3) are set up; the plan asks that the README mention Weblate (it carries the translation badge).

1. Sign in at https://hosted.weblate.org (your GitHub account works). Use your own account, never a shared or bot one.
2. Open https://hosted.weblate.org/hosting/ and start a **Libre** project for Cloudhal. Describe it as "Cloudhal Studio, the admin app of an open-source (Apache-2.0) site platform", and give the repository URL https://github.com/cloudhal-dev/cloudhal.
3. If Weblate asks for anything beyond what is listed here (a review of the project, a contact), answer it yourself. Write to sales@weblate.org if the hosting page is unclear.

## 2. Repository access (you)

Weblate is Git-based: it reads the translation files from a branch and sends translators' work back as commits. **Weblate gets no write access to this repository**: no deploy key, and not the Weblate GitHub app (which pushes branches into the repository itself and needs *Contents* write).
- Why: the `yank-list` branch's ruleset (id 27299802) lets **every deploy key** bypass it (`DeployKey: always`). A write deploy key for Weblate could push to or rewrite `yank-list` past its append-only rules; `yanked.json` is signed, but a replayed older signed list could undo yanks for consumers that keep no state.
- Instead Weblate uses its **GitHub pull-request mode** (VCS *GitHub*, §3): the `weblate` GitHub user (https://github.com/weblate, id 1607653) pushes to its own fork, `weblate/cloudhal`, and opens or updates one pull request into `i18n`. Reading the public repository needs no credentials.
- The workflow's `weblate-pr` job merges that pull request into `i18n` (see below); nobody merges it by hand, and a PR into `i18n` from anyone else is left alone.
- Add Weblate's webhook so it pulls when the branch changes: repository *Settings › Webhooks*, payload URL `https://hosted.weblate.org/hooks/github/`, content type `application/json`, *Just the push event*.
- For the import pull requests (§4), install a GitHub App of your own on this repository with *Contents* and *Pull requests* write, and set its client ID as the repository variable `I18N_APP_CLIENT_ID` and its private key as the secret `I18N_APP_PRIVATE_KEY`. Without it the workflow only reports what waits for import. A pull request opened with the workflow's own token would not run CI, so the App is needed.

Repository settings that guard the translations reaching `main`:

| Setting | Value |
|---|---|
| `main` ruleset (id 25540069) | *Require review from Code Owners* on (`require_code_owner_review`) |
| `.github/CODEOWNERS` | `@Madraka` owns every non-English catalog (`apps/studio/src/i18n/*.ts`, `lazy/*.ts`, `packages/astro-renderer/src/status-strings/*.ts`, `packages/astro-renderer/src/kit-strings/*.ts`), the i18n workflow and scripts, and the file itself; English, `locales.ts`, `namespaces.ts` and the generated loaders, params and status and kit indexes have no owner, so a UI PR that touches only English needs no extra review |
| CI on pull requests | only PRs into `main` (`ci.yml`); a PR into `i18n` runs no CI, the i18n workflow checks Weblate's without running its code |

### The `i18n` branch

An orphan branch (no history shared with `main`) that holds only `pnpm i18n:export` output and a README:

```
README.md
i18n/descriptions.json            each key's English text and translator note
i18n/en/<file>.json               the English source (never edited on Weblate)
i18n/<locale>/<file>.json         one language, nested JSON, ICU MessageFormat 1 values
```

`.github/workflows/i18n-branch.yml` keeps it current; nobody edits it by hand:
- **sync** (main → `i18n`): on every push to `main` that touches a catalog (and by hand: Actions › i18n branch › Run workflow › sync). The first run creates the branch. Run it once before you create the components.
- **weblate-pr** (Weblate's PR → `i18n`): daily, before import (and by hand › import). It finds the open PRs into `i18n` by `weblate` from a fork `weblate/…`, fetches each head as git objects only (no checkout, no `pull_request_target`, none of its code runs), and refuses it unless it only modifies existing `i18n/<locale>/<file>.json` files of a registered language other than English, as plain files with nested JSON string values (`node scripts/i18n-branch.ts check-pr`): never `i18n/en/`, `descriptions.json`, a new or deleted file, a symlink or anything else. A PR that passes is merged into `i18n` through the API, pinned to the commit it checked; one that fails stays open and the run fails, so it shows in Actions. Merging (rather than leaving the PR open until main has the strings) keeps Weblate's commits in `i18n`'s history, so its next rebase is a fast-forward and the PR closes as merged; a long-lived PR would instead meet the same lines rewritten by sync and stop on a rebase conflict.
- **import** (`i18n` → main's catalogs): daily, after weblate-pr (and by hand › import). It merges the branch into main's catalogs and runs `pnpm i18n:import` and its catalog tests. It reads untrusted text, so it holds **no token that can write**: its result, a patch and the PR body, goes to the next job as an artifact.
- **open-pr** (→ a PR to main): applies the patch to the git index only (nothing the import job wrote is loaded or run), refuses it unless it modifies only existing non-English catalogs of registered languages (`node scripts/i18n-branch.ts check-import`: never English, `locales.ts`, the loaders, the status catalog index, a new or deleted file), and only then takes the GitHub App's token to open or update one pull request from `i18n/weblate-import`. A code owner reviews and merges it after CI (`.github/CODEOWNERS`, §2). The PR changes no `reviewed` flag.
- Both merge per key against the last sync commit (the `I18n-Source:` trailer): whoever changed a key since then wins; if both did, the Weblate value wins and the PR lists the key. A new English key reaches Weblate with main's AI draft; a key removed on main disappears from the branch. The sync commit is trusted only on the branch's first-parent line and only when `github-actions[bot]` committed it (or an address in `I18N_SYNC_COMMITTERS`): a trailer inside a Weblate commit, whose author a translator chooses, is ignored.

#### What the import checks (the gate)

`pnpm i18n:import` holds every translated message to its English source (`scripts/i18n-exchange/checks.ts`), in every namespace and the status pages:
- **Keys**: none missing, none extra; valid ICU MessageFormat 1 (RFC-0032).
- **Arguments** by name and kind: every `{name}` English uses and no other. Plural and select branches count as one set; `#` is the plural's own number. A select stays a select with every English option; a number may be printed plainly and a plain value may choose a plural. A translation that drops `{type}` or uses an argument the code does not pass is refused.
- **Length**: at most 4 × English + 200 characters.
- **Links**: no `http://`, `https://` or `www.` where English has none.

A language with any problem is **skipped whole**: it keeps main's catalogs, the other languages are still imported, and the run fails with the list in the job summary and the PR body ("Not imported"). A folder on the branch, or in `.i18n/`, that is no registered language is reported the same way. Fix the string on Weblate; the next run brings the language in.

Translations are text only: no rich text, and the status pages escape what they print. Keep it that way.

**Security wording.** For every changed key in `oauthConsent`, `connectedAgents` and core `agents.*`, `approvals.*`, `auth.*`, `invites.*`, `inviteAccept.*` and `members.*`, the PR body shows the English text and the old and new value per language, as plain text. Read them before merging: these are the consent, sign-in, invitation, membership, approval and agent screens.
- By hand, from a checkout of `main`: `git fetch origin i18n`, `node scripts/i18n-branch.ts stage`, `pnpm i18n:import`, then a PR.

## 3. Project and components (you)

**Project** settings:

| Setting | Value |
|---|---|
| Enable reviews | on (translated → approved by a reviewer) |
| Enable source reviews | off |
| Translation license | Apache License 2.0 |
| Access control | Public (the Libre plan's condition) |

Then give reviewers the *Review strings* permission per language (*Users* › teams, or a reviewer team per language).

**Components**: one per catalog file, all from the same repository and branch, 21 today: `core`, `status`, `kit` and the 18 namespaces `aiSettings`, `analytics`, `analyticsSettings`, `appearance`, `bodyEditor`, `build`, `collections`, `comments`, `commentsSettings`, `connectedAgents`, `fields`, `listings`, `media`, `menus`, `oauthConsent`, `readers`, `scheduleSettings`, `schedules`. Create the first (`core`) from the repository and the others with *Additional component from the same repository* (they share its clone and its one pull request). For each, `<file>` being its name:

| Setting | Value |
|---|---|
| Version control system | **GitHub** (pull requests from Weblate's fork; never *Git* with a deploy key, never the GitHub app) |
| Source code repository | `https://github.com/cloudhal-dev/cloudhal.git` for `core`; `weblate://cloudhal/core` for the other 20 (they share its clone, so Weblate opens one PR for all) |
| Repository branch | `i18n` (the PRs' base) |
| Repository push URL | empty (Weblate pushes to its fork) |
| Push branch | empty: Weblate names the branch in its fork itself (`weblate-cloudhal-core`); the PR goes from there into `i18n` |
| File format | JSON nested structure file (`json-nested`) |
| File mask | `i18n/*/<file>.json` |
| Monolingual base language file | `i18n/en/<file>.json` |
| Edit base file | off (English changes only on `main`) |
| Template for new translations | empty |
| Language code style | BCP style using hyphen as a separator (the folders are `pt-BR`, `zh-Hans`) |
| Adding new translation | Contact maintainers (a language is added in `apps/studio/src/i18n/locales.ts` first) |
| Manage strings | off |
| Translation flags | `icu-message-format` (ICU syntax and placeholders, RFC-0032) |
| Enforced checks | `icu_message_format`: Weblate then stops a string with broken ICU syntax or placeholders before it reaches the branch, where the import would hold back its whole language |
| Translation quality filter (commit) | Commit all translations regardless of quality |
| Merge style | Rebase (Weblate rebases its fork branch onto `i18n` after each sync) |
| Push on commit | on, with a short commit delay |
| Source language | English |
| File format parameters | JSON indentation 2, keys not sorted, if the component offers these: the files then stay byte-for-byte what `pnpm i18n:export` writes, and diffs show only changed strings |

After the first scan, check that every language shows up: Weblate should read `zh-Hans` as Chinese (Simplified) and `pt-BR` as Portuguese (Brazil). If it does not, add a language alias in the component's language mapping.

Two components are visitor-facing. `status` holds the site status pages (coming soon, maintenance, unavailable, error, expired preview link) from `packages/astro-renderer/src/status-strings/` (RFC-0043 §1.5), about 15 keys. Its messages take simple `{name}` arguments only, never `plural` or `select`. `kit` holds the words of the platform kit's page layout (the menus, the announcement and consent bars, toasts, the preview and translation notices, the search modal) from `packages/astro-renderer/src/kit-strings/` (RFC-0050 §3), about 50 keys: simple `{name}` arguments, plus one `plural` (`searchModal.count`, where `#` is the number). A theme's own `strings.ts` and the site's `strings` setting go over these words. Give both the same flags.

**Glossary**: in the project's glossary component, upload `docs/i18n-review/glossary/<locale>.csv` for each language (*Upload*, "Add as translation"; the CSV has a header row: `source`, `target`, `developer_comments`). The rows come from §6; the *Keep as is* rows are names that stay in English, which you can mark `read-only` with a bulk edit. `docs/i18n-review/glossary.csv` has every language side by side. Both are generated from §6 by `node scripts/i18n-glossary.ts`, and a test fails when they are stale.

**Translator notes**: JSON carries no notes into Weblate. Each key's English text and note are in `i18n/descriptions.json`; link it from the project's instructions. (Loading the notes as Weblate *explanations* is a follow-up.)

### What state the AI drafts arrive in

Weblate's JSON formats store no review state ([formats/json](https://docs.weblate.org/en/latest/formats/json.html): its feature table has no states row; [formats](https://docs.weblate.org/en/latest/formats.html): many formats only differentiate untranslated and translated). So every string read from the branch, every AI draft included, arrives as **Translated**, which Weblate shows as **Waiting for review** once reviews are on ([workflows](https://docs.weblate.org/en/latest/workflows.html)). Nothing read from a file is **Approved**: only a reviewer approves, on Weblate. When English changes on `main`, Weblate marks that string's translations as needing editing on the next sync.

Approvals never leave Weblate: the files hold text, not states. So **you set `reviewed: true`** for a language in `apps/studio/src/i18n/locales.ts` (a PR) when Weblate shows every string of every component approved for it; agents never do.

Do not install add-ons that change states in bulk on the drafts (*Bulk edit* to *Approved*). Marking them *Needs editing* instead is allowed but not needed: *Waiting for review* already says that nobody has checked them.

### Where the project is linked

The engage page, https://hosted.weblate.org/engage/cloudhal/, is `TRANSLATION_REVIEW_URL` in `apps/studio/src/lib/translation-review.ts` (Studio's language menus link there) and the link in README.md (with the status badge `https://hosted.weblate.org/widget/cloudhal/svg-badge.svg`), CONTRIBUTING.md, `docs/guides/help-translate.md` and `docs/i18n-review/calls/`. If the project moves, change all of them.

## 4. What agents do, and what stays yours

| Agents (in PRs you review) | You |
|---|---|
| Keep the `i18n` branch tooling working (`scripts/i18n-branch.ts`, the workflow) | Create the account, apply, accept Weblate's terms, create the project and components (GitHub mode) |
| Review and fix the import PRs when a check fails | The webhook and the import App; never a deploy key or write access for Weblate; the ruleset's code-owner review |
| Draft new strings and run the AI consistency pass (`translate` skill) on `main`, uploading nothing themselves | Invite and approve reviewers; set `reviewed: true` when Weblate shows a language fully approved |
| Keep English the only hand-edited catalog | Settle disputes about terms (glossary); decide paid proofreading (ADR-0034) |

## 5. Not in scope yet

Visitor-facing strings (themes, privacy notices on sites) are not on Weblate yet (ADR-0034).

## 6. Glossary of coined terms

Studio coins a few terms of its own (issue #112). Each language should use one rendering for each, so drafts and reviewers stay consistent. The table is the rendering the catalogs use after the QA pass of November 2026 ([docs/i18n-review/qa-2026-11.md](../i18n-review/qa-2026-11.md)), normally the majority form in that language's Studio. Swedish (`sv`), added in December 2026, was drafted with its row from the start. It holds within the reviewed namespaces (the pass's 494 keys); elsewhere the pass only searched for the variant forms it had found and fixed the clear cases, and the report lists the strings it left ("Outside the 494 keys"). Other catalogs may still use older terms: when you find one, align it. Reviewers may change a term: change it in every key that uses it, and in this table, in the same PR. On Weblate, these rows go into the project glossary.

General rules for every language:

- Product and technical names stay as they are: Cloudhal, Studio, MCP, OAuth, URL, JSON, Markdown, Snapshot, Release, SEO, sitemap.xml, file paths, environment variables and CLI flags.
- Names of buttons in other apps (Claude's *Settings* and *Connectors*, Claude Code's *Authenticate*, MCP Inspector's *Streamable HTTP* and *Quick OAuth Flow*) stay in English unless that app is localized in your language.
- Studio uses the language's usual UI register throughout, and one register per language: informal where Studio already is (Turkish *sen*, German *du*, Spanish *tú*, Swedish *du*, Korean 해요체), formal where it already is (French *vous*, Indonesian *Anda*, Persian *شما*). Hebrew uses gender-neutral forms (plural or impersonal imperatives). The status pages are read by site visitors: neutral public register.
- Turkish says *giriş yap* for sign in, never *oturum aç*, and *çıkış yap* for signing out of Studio; *oturumu kapat* (close the session) remains in the session list and the invite page (left for the owner, see the report).

### Content

| Language | collection | entry | field | listing fields | structured data |
|---|---|---|---|---|---|
| `tr` | koleksiyon | kayıt | alan | liste alanları | yapılandırılmış veri |
| `de` | Sammlung | Eintrag | Feld | Listenfelder | strukturierte Daten |
| `es` | colección | entrada | campo | campos de listado | datos estructurados |
| `fr` | collection | entrée | champ | champs de liste | données structurées |
| `it` | raccolta | voce | campo | campi di elenco | dati strutturati |
| `pt-BR` | coleção | entrada | campo | campos de listagem | dados estruturados |
| `nl` | collectie | item | veld | lijstvelden | gestructureerde gegevens |
| `pl` | kolekcja | wpis | pole | pola list | dane strukturalne |
| `sv` | samling | post | fält | listfält | strukturerad data |
| `ru` | коллекция | запись | поле | поля списков | структурированные данные |
| `uk` | колекція | запис | поле | поля списків | структуровані дані |
| `ja` | コレクション | エントリー | フィールド | リスト用フィールド | 構造化データ |
| `ko` | 컬렉션 | 항목 | 필드 | 목록 필드 | 구조화된 데이터 |
| `zh-Hans` | 集合 | 条目 | 字段 | 列表字段 | 结构化数据 |
| `hi` | संग्रह | एंट्री | फ़ील्ड | लिस्टिंग फ़ील्ड | स्ट्रक्चर्ड डेटा |
| `id` | Koleksi | Entri | Kolom | Kolom daftar | Data terstruktur |
| `ar` | المجموعة | الإدخال | الحقل | حقول القوائم | البيانات المنظمة |
| `fa` | مجموعه | ورودی | فیلد | فیلدهای فهرست | داده‌های ساختاریافته |
| `he` | אוסף | רשומה | שדה | שדות רשימה | נתונים מובנים |

### Expiry

The two actions must read as clearly different: *Leave lists* keeps the page at its address, *Hide the page* makes it answer “not found”. Write them as actions on the entry, never as an order to the reader (“leave the lists!”).

| Language | expiry | Leave lists (unlist) | Hide the page (hide) | Ended (collection rule) |
|---|---|---|---|---|
| `tr` | sona erme | Listelerden çıkar | Sayfayı gizle | Sona erdi (koleksiyon kuralı) |
| `de` | Ablauf | Aus Listen nehmen | Seite ausblenden | Beendet (Sammlungsregel) |
| `es` | caducidad | Salir de las listas | Ocultar la página | Finalizada (regla de la colección) |
| `fr` | expiration | Retirer des listes | Masquer la page | Terminée (règle de la collection) |
| `it` | scadenza | Togli dagli elenchi | Nascondi la pagina | Terminata (regola della raccolta) |
| `pt-BR` | expiração | Sair das listas | Ocultar a página | Encerrada (regra da coleção) |
| `nl` | verloopdatum (regel: verloopregel) | Uit lijsten halen | Pagina verbergen | Beëindigd (collectieregel) |
| `pl` | wygaśnięcie | Usuń z list | Ukryj stronę | Zakończone (reguła kolekcji) |
| `sv` | utgång | Ta bort från listor | Dölj sidan | Avslutad (samlingsregel) |
| `ru` | истечение срока | Убрать из списков | Скрыть страницу | Завершено (правило коллекции) |
| `uk` | закінчення терміну | Прибрати зі списків | Сховати сторінку | Завершено (правило колекції) |
| `ja` | 有効期限 | リストから外す | ページを非表示にする | 終了（コレクションのルール） |
| `ko` | 만료 | 목록에서 제외 | 페이지 숨기기 | 종료됨(컬렉션 규칙) |
| `zh-Hans` | 到期 | 移出列表 | 隐藏页面 | 已结束（集合规则） |
| `hi` | समाप्ति | सूचियों से हटाएँ | पेज छिपाएँ | ख़त्म हुई (संग्रह का नियम) |
| `id` | Kedaluwarsa | Keluarkan dari daftar | Sembunyikan halaman | Berakhir (aturan koleksi) |
| `ar` | الانتهاء | الخروج من القوائم | إخفاء الصفحة | انتهى (قاعدة المجموعة) |
| `fa` | انقضا | خروج از فهرست‌ها | پنهان کردن صفحه | پایان‌یافته (قاعدهٔ مجموعه) |
| `he` | תפוגה | יציאה מרשימות | הסתרת העמוד | הסתיימה (כלל האוסף) |

### Comparison operators

`listings:contentList.ops.*`. Dates: *is before / is on or before / is after / is on or after*; numbers: *is less than / is at most / is greater than / is at least*. The date forms must also read with the value *Now*.

| Language | dates | numbers |
|---|---|---|
| `tr` | öncesinde / aynı gün ya da öncesinde / sonrasında / aynı gün ya da sonrasında | küçüktür / en fazla / büyüktür / en az |
| `de` | liegt vor / liegt am oder vor / liegt nach / liegt am oder nach | ist kleiner als / ist höchstens / ist größer als / ist mindestens |
| `es` | es anterior a / es igual o anterior a / es posterior a / es igual o posterior a | es menor que / es como máximo / es mayor que / es como mínimo |
| `fr` | est avant / est antérieur ou égal à / est après / est postérieur ou égal à | est inférieur à / est au plus / est supérieur à / est au moins |
| `it` | è prima di / è entro / è dopo / è a partire da | è minore di / è al massimo / è maggiore di / è almeno |
| `pt-BR` | é antes de / é em ou antes de / é depois de / é em ou depois de | é menor que / é no máximo / é maior que / é no mínimo |
| `nl` | is vóór / is op of vóór / is na / is op of na | is kleiner dan / is hoogstens / is groter dan / is minstens |
| `pl` | jest przed / jest nie później niż / jest po / jest nie wcześniej niż | jest mniejsze niż / wynosi najwyżej / jest większe niż / wynosi co najmniej |
| `sv` | är före / är på eller före / är efter / är på eller efter | är mindre än / är högst / är större än / är minst |
| `ru` | раньше / не позже / позже / не раньше | меньше / не больше / больше / не меньше |
| `uk` | раніше / не пізніше / пізніше / не раніше | менше / не більше / більше / не менше |
| `ja` | より前 / 以前 / より後 / 以降 | より小さい / 以下 / より大きい / 以上 |
| `ko` | 이전 / 당일 또는 이전 / 이후 / 당일 또는 이후 | 미만 / 이하 / 초과 / 이상 |
| `zh-Hans` | 早于 / 不晚于 / 晚于 / 不早于 | 小于 / 不大于 / 大于 / 不小于 |
| `hi` | से पहले है / को या उससे पहले है / के बाद है / को या उसके बाद है | से कम है / अधिकतम है / से ज़्यादा है / कम से कम है |
| `id` | sebelum / pada atau sebelum / setelah / pada atau setelah | kurang dari / paling banyak / lebih dari / paling sedikit |
| `ar` | قبل / في أو قبل / بعد / في أو بعد | أقل من / على الأكثر / أكثر من / على الأقل |
| `fa` | پیش از / در یا پیش از / پس از / در یا پس از | کمتر از / حداکثر / بیشتر از / حداقل |
| `he` | לפני / ב- או לפני / אחרי / ב- או אחרי | קטן מ / לכל היותר / גדול מ / לפחות |

### Agents and identity

Security wording: *not verified* stays a plain negation (not “not yet verified”), and *self-registered* says the app registered itself.

| Language | connected agent | agent key | self-registered | not verified | setup link |
|---|---|---|---|---|---|
| `tr` | bağlı agent | agent anahtarı | kendini kaydetmiş | doğrulanmamış | kurulum bağlantısı |
| `de` | verbundener Agent (Plural: Agents) | Agent-Schlüssel | selbst registriert | nicht geprüft | Einrichtungslink |
| `es` | agente conectado | clave de agente | autorregistrado | sin verificar | enlace de configuración |
| `fr` | agent connecté | clé d’agent | auto-enregistré | non vérifié | lien de configuration |
| `it` | agente connesso / collegato | chiave agente | registrato da sé | non verificato | link di configurazione |
| `pt-BR` | agente conectado | chave de agente | autorregistrado | não verificado | link de configuração |
| `nl` | gekoppelde agent | agentsleutel | zelf geregistreerd | niet geverifieerd | installatielink |
| `pl` | połączony agent | klucz agenta | zarejestrowany samodzielnie | niezweryfikowany | link konfiguracyjny |
| `sv` | ansluten agent | agentnyckel | självregistrerad | inte verifierad | konfigurationslänk |
| `ru` | подключённый агент | ключ агента | зарегистрировался сам | не проверен | ссылка настройки |
| `uk` | під'єднаний агент | ключ агента | зареєструвався сам | не перевірений | посилання для налаштування |
| `ja` | 接続済みのエージェント | エージェントキー | 自己登録 | 未確認 | セットアップリンク |
| `ko` | 연결된 에이전트 | 에이전트 키 | 자체 등록됨 | 확인되지 않음 | 설정 링크 |
| `zh-Hans` | 已连接的智能体 | 智能体密钥 | 自行注册 | 未经验证 | 设置链接 |
| `hi` | कनेक्ट किए गए एजेंट | एजेंट कुंजी | स्वयं पंजीकृत | सत्यापित नहीं | सेटअप लिंक |
| `id` | Agen terhubung | kunci agen | Terdaftar sendiri | tidak terverifikasi | tautan penyiapan |
| `ar` | الوكلاء المتصلون | مفتاح وكيل | مسجّل ذاتيًا | غير مُتحقَّق منه | رابط الإعداد |
| `fa` | عامل متصل | کلید عامل | خودثبت‌شده | تأییدنشده | پیوند راه‌اندازی |
| `he` | סוכן מחובר | מפתח סוכן | נרשם בעצמו | לא מאומת | קישור ההגדרה |

### Consent screen

Use one verb for approve across the consent screen and the setup hints, the same as the Approve button.

| Language | permissions (scopes) | agent mode | Approve | Deny | Disconnect |
|---|---|---|---|---|---|
| `tr` | izinler | agent modu | Onayla | Reddet | Bağlantıyı kes |
| `de` | Berechtigungen | Agent-Modus | zustimmen | ablehnen | trennen |
| `es` | permisos | modo del agente | aprobar | rechazar | desconectar |
| `fr` | autorisations | mode de l’agent | approuver | refuser | déconnecter |
| `it` | autorizzazioni | modalità dell’agente | Approva | Rifiuta | Scollega |
| `pt-BR` | permissões | modo do agente | Aprovar | Recusar | Desconectar |
| `nl` | rechten | agentmodus | Goedkeuren | Weigeren | Ontkoppelen |
| `pl` | uprawnienia | tryb agenta | Zatwierdź | Odrzuć | Odłącz |
| `sv` | behörigheter | agentläge | Godkänn | Neka | Koppla från |
| `ru` | разрешения | режим агента | Разрешить | Отклонить | Отключить |
| `uk` | дозволи | режим агента | Дозволити | Відхилити | Від'єднати |
| `ja` | 権限 | エージェントモード | 承認 | 拒否 | 接続を解除 |
| `ko` | 권한 | 에이전트 모드 | 승인 | 거부 | 연결 해제 |
| `zh-Hans` | 权限 | 智能体模式 | 批准 | 拒绝 | 断开连接 |
| `hi` | अनुमतियां | एजेंट मोड | मंज़ूर करें | अस्वीकार करें | डिस्कनेक्ट करें |
| `id` | Izin | Mode agen | Setujui | Tolak | Putuskan koneksi |
| `ar` | الأذونات | وضع الوكيل | موافقة | رفض | اقطع الاتصال |
| `fa` | مجوزها | حالت عامل | تأیید | رد | قطع اتصال |
| `he` | הרשאות | מצב הסוכן | אישור | דחייה | ניתוק |

### Open term questions for reviewers

- **hi**: *entry* is एंट्री and *collection* संग्रह (the majority forms); प्रविष्टि would pair better with संग्रह. A reviewer may switch every key.
- **fa**: *entry* is ورودی (the majority); مطلب may read more naturally. A reviewer may switch every key.
- **it**: *self-registered* is “Registrato da sé”; “Autoregistrato” is the usual form. A reviewer may switch both labels.
- **de**, **ru**, **uk**, **it**: the setup hints still use a second verb for approving or connecting in a few keys (listed as review items in the QA report).

## 7. Reviewing your language

Thank you for reviewing. Review on [Weblate](https://hosted.weblate.org/engage/cloudhal/): `docs/guides/help-translate.md` says how. If you prefer Git, review in the repository:

1. Export your language: `pnpm i18n:export` writes `.i18n/<locale>/<file>.json` for every language, with English in `.i18n/en/` and each key's English text and translator note in `.i18n/descriptions.json`.
2. Read [the QA report](../i18n-review/qa-2026-11.md) for your language: what was fixed and the open review items. Use the glossary above.
3. Edit only `.i18n/<locale>/*.json`: same keys, nesting and order as English, ICU MessageFormat values (keep every `{argument}`; a `plural` needs every category your language has; the `translate` skill in `.agents/skills/translate/SKILL.md` has the rules).
4. Import: `pnpm i18n:import --locale <locale>`. It checks keys and ICU syntax, rewrites the catalogs and runs the catalog tests. Never edit `apps/studio/src/i18n/<locale>.ts` by hand; the check fails.
5. Open a pull request that says which parts you reviewed. When a person has reviewed the whole catalog, the owner sets `reviewed: true` for the language in `apps/studio/src/i18n/locales.ts` (agents never do).
