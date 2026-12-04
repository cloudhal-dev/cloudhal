---
"@cloudhal/cli": minor
---

`cloudhal init` now writes the project guide of RFC-0049 into every new project: `cloudhal.ownership.json` (the starter and the CLI version that copied it, with `source: true` from a source checkout), an `AGENTS.md` with the managed `cloudhal-agent-rules` block (which files are yours, which are platform files and the hook to use instead, the shared and generated files, the stability promise), a `CLAUDE.md` with the `@AGENTS.md` line, and two coding-agent skills, `cloudhal-theme-block` and `cloudhal-site-upgrade`, in `.agents/skills/` and `.claude/skills/`. Text outside the block's markers, and anything else in `CLAUDE.md`, is never changed. The blog starter gains an empty `src/styles/site.css`, imported last by `global.css`: put your own CSS there instead of editing the platform stylesheets.
