/**
 * The cli test files the "parallel" Vitest project runs two at a time (#814); every other file is
 * in "serial", one at a time. A new test file is serial until it is listed here.
 *
 * List a file only when it shares nothing with another file: no `init`, starter copy or starter
 * `node_modules`, no Astro or site build, no `dev`/`studio` server, no wrangler or workerd
 * harness, no fixed port, no `~/.cloudhal`, no `process.env` or `globalThis.fetch` change, no
 * `process.chdir`, no timing-sensitive child processes, and only its own `mkdtemp` directories.
 * When in doubt, leave it serial.
 */
export const PARALLEL_TEST_FILES: readonly string[] = [
  // The archive format and the export/import commands over site-fixture.ts's temp stores.
  "archive-bundle",
  "archive-hostile",
  "archive-interop", // runs the system `tar` on its own temp files
  "archive-manifest",
  "archive-parts",
  "archive-roundtrip",
  "archive-tar",
  "demo-archive", // reads the committed archive, imports into a temp project
  "export-cli",
  "import-cli",
  "import-references",
  "import-replace",
  "import-switch",
  // Commands over a local store in their own temp project (seedStarterSite is store data only).
  "blocks-rename-cli",
  "forms-local",
  "gc-move-cli",
  "migrate",
  "owner",
  "site-cli",
  // Config parsing, wrangler config shapes and helpers with injected fetch, env or builder.
  "ai-cli",
  "cli-commands",
  "config-agents",
  "config-forms",
  "config-media",
  "deploy-catalog-audit",
  "deployed-urls",
  "hardening-cli",
  "mail-address",
  "mail-cli",
  "motion-cli",
  "multi-site-deploy",
  "passkeys-cli",
  "search-deploy",
  "semver-range",
  "site-rebuild",
  "studio-build",
  "token-propagation",
  // Self-host settings and the scripted SMTP client (env objects and connections injected).
  "gc-vars",
  "selfhost-browser",
  "selfhost-forms-mail",
  "selfhost-otel",
  "selfhost-smtp",
  // Release and i18n scripts over their own temp dirs, and checks that read committed files.
  "contributor-switch",
  "docs-deploy-workflow",
  "i18n-branch",
  "i18n-catalog-entries",
  "i18n-exchange-checks",
  "release-bundle-publish",
  "release-bundle-sign",
  "release-bundle-verify",
  "release-extract",
  "release-notes-fit",
  "release-plan",
  "release-publish-plan",
  "release-trust-assets",
  "release-workflows",
  "ui-sdk-dependency",
  "yank-list-workflow",
];
