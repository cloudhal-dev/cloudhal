/**
 * RFC-0052 §8's Chrome tier: the run as Markdown for the job summary (`$GITHUB_STEP_SUMMARY`):
 * each pattern by mode, the problems with the last steps' ARIA changes, the self-test, and the
 * report-only `style-src 'self'` violations (the `style=` attributes `SITE_CSP`'s
 * `style-src-attr` still allows, #826). Pure.
 */
import { type CaseResult, caseFails, type Verdict } from "./verdict.ts";

const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The last steps of a failed case, with what each changed. */
function stepLines(r: CaseResult, last = 6): string[] {
  const out: string[] = [];
  for (const s of r.steps.slice(-last)) {
    out.push(`  - \`${s.key}\` → ${cell(s.focus)}`);
    for (const a of s.added.slice(0, 4)) out.push(`    - \`+ ${cell(a)}\``);
    for (const a of s.removed.slice(0, 4)) out.push(`    - \`- ${cell(a)}\``);
  }
  return out;
}

function failureLines(r: CaseResult): string[] {
  const out = [`- **${cell(r.label)}** (${r.mode})`];
  if (r.error) out.push(`  - error: ${cell(r.error)}`);
  for (const p of r.problems.slice(0, 12)) out.push(`  - ${cell(p)}`);
  for (const v of r.csp.filter((x) => !x.report))
    out.push(`  - CSP violation: \`${cell(v.directive)}\` blocked ${cell(v.blocked || "inline")}`);
  if (r.steps.length) out.push("  - last steps:", ...stepLines(r));
  return out;
}

/** The summary's Markdown. */
export function summaryMarkdown(results: readonly CaseResult[], v: Verdict): string {
  const real = results.filter((r) => r.broken === undefined);
  const modes = [...new Set(real.map((r) => r.mode))];
  const labels = [...new Set(real.map((r) => `${r.pattern} · ${r.label}`))];
  const lines = [
    `## Accessibility patterns in Chrome (RFC-0052 §8): ${v.ok ? "passed" : "failed"}`,
    "",
    `| Pattern · case | ${modes.join(" | ")} |`,
    `| --- | ${modes.map(() => "---").join(" | ")} |`,
  ];
  for (const label of labels) {
    const row = modes.map((m) => {
      const r = real.find((x) => `${x.pattern} · ${x.label}` === label && x.mode === m);
      return !r ? "–" : caseFails(r) ? "fail" : "pass";
    });
    lines.push(`| ${cell(label)} | ${row.join(" | ")} |`);
  }
  if (v.failed.length) lines.push("", "### Problems", "", ...v.failed.flatMap(failureLines));
  lines.push("", "### Self-test (deliberately broken fixtures must fail)", "");
  if (!v.selfTest.length) lines.push("- no broken fixture ran: the self-test is missing");
  for (const s of v.selfTest)
    lines.push(`- ${s.caught ? "ok" : "**not caught**"}: ${cell(s.name)}: ${cell(s.detail)}`);
  lines.push(
    "",
    "### Report-only `style-src 'self'` without `style-src-attr` (recorded, not failed; #826)",
    "",
  );
  if (!v.reportOnly.size) lines.push("- none");
  for (const [key, { count, cases }] of [...v.reportOnly].sort((a, b) => b[1].count - a[1].count))
    lines.push(
      `- \`${cell(key)}\`: ${count}× in ${cases.slice(0, 4).map(cell).join(", ")}${cases.length > 4 ? ", …" : ""}`,
    );
  return `${lines.join("\n")}\n`;
}
