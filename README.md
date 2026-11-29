# Cloudhal Studio translations (the `i18n` branch)

Hosted Weblate reads and writes this branch (issue #112, ADR-0034). It holds only
`pnpm i18n:export` output: `i18n/en/<file>.json` is the English source, `i18n/<locale>/<file>.json`
one language, `i18n/descriptions.json` each key's English text and translator note.

Do not open pull requests against this branch and do not edit it by hand: translate on Weblate, or
follow docs/guides/translations-weblate.md on `main`. A workflow on `main`
(.github/workflows/i18n-branch.yml) writes main's catalogs here and brings Weblate's commits back to
`main` through a pull request that runs `pnpm i18n:import` and its checks.
