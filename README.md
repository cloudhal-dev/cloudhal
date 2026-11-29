# Cloudhal Studio translations (the `i18n` branch)

Hosted Weblate reads and writes this branch (issue #112, ADR-0034). It holds only
`pnpm i18n:export` output: `i18n/en/<file>.json` is the English source, `i18n/<locale>/<file>.json`
one language, `i18n/descriptions.json` each key's English text and translator note.

Do not edit it by hand or open pull requests against it: translate on Weblate, or follow
docs/guides/translations-weblate.md on `main`. Weblate has no write access; its pull request from
the `weblate` user's fork is the only one merged here, by a workflow on `main`
(.github/workflows/i18n-branch.yml), after a check that it changes only translation files. The
same workflow writes main's catalogs here and brings Weblate's work back to `main` through a pull
request that runs `pnpm i18n:import` and its checks.
