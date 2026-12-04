---
"@cloudhal/cli": minor
---

New `cloudhal upgrade --files [--dry-run]` (RFC-0050 §8): moves a project made by an older release to the thin layout, after `cloudhal upgrade` and the install. It refuses unless the installed `@cloudhal/cli` is the CLI you run, the installed `@cloudhal/astro-renderer` has the kit, and every file it removes or rewrites is committed in git (outside git it copies each to `<path>.cloudhal-old` first); each refusal has a stable code (`installed_cli_mismatch`, `kit_unavailable`, `paths_dirty`, `backup_exists`, `cli_behind`, `project_unsupported`, `files_with_to`).

- The route unit (`src/pages/[...path].astro`, `src/layouts/Base.astro` and the four chrome components) moves only whole: when none of it is edited, it goes with the unedited endpoints and `src/middleware.ts`, and `kit` is added to `astro.config.mjs` (an edited endpoint stays and keeps its switch off). When any of it is edited, nothing in it moves, kit mode stays off, and the report writes `astro.config.mjs.cloudhal-new` and `src/styles/global.css.cloudhal-new` and names the hook for each edit, such as `overlaysHeader` for a header laid over your own hero.
- The unedited package stylesheets go and `global.css` becomes the short one; an edited stylesheet stays, imported by it.
- Your files are never written. A file of yours that imports a moved file keeps it in place. The report prints the `defineTheme({ templates })` snippet for `src/theme.ts`.
- It writes the manifest, the `AGENTS.md` block and the skills as `cloudhal upgrade` does. The `cloudhal-site-upgrade` skill, the release notes and `deploy --release`'s "older release layout" message now name the step.
