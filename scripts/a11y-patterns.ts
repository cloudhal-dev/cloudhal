/**
 * RFC-0052 §8's Chrome tier, CI only: the APG keyboard patterns (dialog, disclosure, radio group,
 * slider, carousel, tooltip; tabs in P3) on the gallery fixture, in the runner's Chrome over the
 * DevTools protocol, at LTR and RTL × light and dark. Each pattern checks its keys (arrows
 * mirrored in RTL), focus order, visible focus (≥ 3:1) and ARIA after each step; any violation of
 * the site's CSP fails (since #826 `style-src 'self'`, so an inline `<style>` fails too), and a
 * report-only `style-src 'self'` without `style-src-attr` records the `style=` attributes the
 * primitives still draw. A deliberately broken
 * fixture per self-test must fail its pattern, or the run fails.
 *
 * `.github/workflows/ci.yml` (job `a11y-chrome`) runs it; it refuses to start outside GitHub
 * Actions, so Chrome is never launched on a developer's machine. The pure parts are tested by
 * `packages/astro-renderer/test/a11y-patterns.test.ts`.
 *
 *   node scripts/a11y-patterns.ts
 *
 * The findings, with each failed case's last steps and the report-only violations, go to the job
 * summary (`$GITHUB_STEP_SUMMARY`). Ported checks and their licence: THIRD_PARTY_NOTICES.md.
 */
import { appendFileSync } from "node:fs";

if (process.env.GITHUB_ACTIONS !== "true") {
  console.error(
    "a11y-patterns runs in CI only (.github/workflows/ci.yml, job a11y-chrome), never locally",
  );
  process.exit(2);
}

const { runPatterns } = await import("./a11y-patterns/run.ts");
const { verdict } = await import("./a11y-patterns/verdict.ts");
const { summaryMarkdown } = await import("./a11y-patterns/summary.ts");

const results = await runPatterns();
const v = verdict(results);
const summary = summaryMarkdown(results, v);
console.log(`\n${summary}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
for (const r of v.failed)
  console.log(
    `::error title=a11y ${r.pattern}::${r.label} (${r.mode}): ${r.error ?? r.problems[0] ?? "CSP violation"}`,
  );
for (const s of v.selfTest.filter((x) => !x.caught))
  console.log(`::error title=a11y self-test::${s.name}: ${s.detail}`);
process.exit(v.ok ? 0 : 1);
