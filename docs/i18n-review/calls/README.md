# Help-wanted calls, one per language (#112)

The text of one GitHub issue per machine-translated Studio language (not Turkish, which is reviewed), in English with one line in the language. Decided 2026-11-29 (ADR-0034 amendment): the PM opens them after review; agents do not.

They link to the Weblate project, https://hosted.weblate.org/engage/cloudhal/. Open them once its components are set up (docs/guides/translations-weblate.md §3), so the link leads to strings to review. For each file:

```bash
gh issue create --repo cloudhal-dev/cloudhal --title "<title>" --body-file docs/i18n-review/calls/<locale>.md --type Task --label "help wanted" --label area:i18n
```

| Locale | Language | Issue title | Body | Open items |
|---|---|---|---|---|
| `de` | German | Help wanted: review Cloudhal Studio in German (de) | [de.md](de.md) | 10 |
| `es` | Spanish | Help wanted: review Cloudhal Studio in Spanish (es) | [es.md](es.md) | 7 |
| `fr` | French | Help wanted: review Cloudhal Studio in French (fr) | [fr.md](fr.md) | 7 |
| `it` | Italian | Help wanted: review Cloudhal Studio in Italian (it) | [it.md](it.md) | 13 |
| `pt-BR` | Portuguese (Brazil) | Help wanted: review Cloudhal Studio in Portuguese (Brazil) (pt-BR) | [pt-BR.md](pt-BR.md) | 6 |
| `nl` | Dutch | Help wanted: review Cloudhal Studio in Dutch (nl) | [nl.md](nl.md) | 8 |
| `pl` | Polish | Help wanted: review Cloudhal Studio in Polish (pl) | [pl.md](pl.md) | 16 |
| `sv` | Swedish | Help wanted: review Cloudhal Studio in Swedish (sv) | [sv.md](sv.md) | 14 |
| `ru` | Russian | Help wanted: review Cloudhal Studio in Russian (ru) | [ru.md](ru.md) | 5 |
| `uk` | Ukrainian | Help wanted: review Cloudhal Studio in Ukrainian (uk) | [uk.md](uk.md) | 7 |
| `ja` | Japanese | Help wanted: review Cloudhal Studio in Japanese (ja) | [ja.md](ja.md) | 5 |
| `ko` | Korean | Help wanted: review Cloudhal Studio in Korean (ko) | [ko.md](ko.md) | 4 |
| `zh-Hans` | Chinese (Simplified) | Help wanted: review Cloudhal Studio in Chinese (Simplified) (zh-Hans) | [zh-Hans.md](zh-Hans.md) | 4 |
| `hi` | Hindi | Help wanted: review Cloudhal Studio in Hindi (hi) | [hi.md](hi.md) | 8 |
| `id` | Indonesian | Help wanted: review Cloudhal Studio in Indonesian (id) | [id.md](id.md) | 5 |
| `ar` | Arabic | Help wanted: review Cloudhal Studio in Arabic (ar) | [ar.md](ar.md) | 6 |
| `fa` | Persian | Help wanted: review Cloudhal Studio in Persian (fa) | [fa.md](fa.md) | 10 |
| `he` | Hebrew | Help wanted: review Cloudhal Studio in Hebrew (he) | [he.md](he.md) | 9 |

The open items come from the language's section of [the QA report](../qa-2026-11.md) (its "for the reviewer" table, the strings left outside the 494 keys, and the open term questions of [the guide's §6](../../guides/translations-weblate.md#open-term-questions-for-reviewers)); the glossary rows from §6. The texts were generated once from those files; if the report changes before the issues are opened, regenerate or edit them by hand.
