/**
 * RFC-0052 §8's Chrome tier: what a run found, and whether it passes. The ARIA snapshot diff of a
 * step, a case's result, and the verdict, which also checks the self-test: every deliberately
 * broken fixture must fail its pattern. Pure.
 */

/** Lines only in `after` (added) and only in `before` (removed), as multisets, sorted. */
export function diffLines(
  before: readonly string[],
  after: readonly string[],
): { added: string[]; removed: string[] } {
  const minus = (a: readonly string[], b: readonly string[]) => {
    const left = [...b];
    return a
      .filter((line) => {
        const at = left.indexOf(line);
        if (at < 0) return true;
        left.splice(at, 1);
        return false;
      })
      .sort();
  };
  return { added: minus(after, before), removed: minus(before, after) };
}

/** One key pressed: where focus went, and what the ARIA snapshot of the widget gained and lost. */
export interface Step {
  readonly key: string;
  readonly focus: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** A Content-Security-Policy violation the page raised (`securitypolicyviolation`). */
export interface CspEntry {
  readonly directive: string;
  readonly blocked: string;
  readonly sample: string;
  /** From the report-only policy (`style-src 'self'`, attributes too): recorded, never a failure. */
  readonly report: boolean;
}

export interface CaseResult {
  readonly pattern: string;
  /** The gallery case: primitive and variant. */
  readonly label: string;
  /** `ltr light`, `rtl dark`, … */
  readonly mode: string;
  /** Set on a deliberately broken fixture: what it breaks. */
  readonly broken?: string;
  readonly problems: readonly string[];
  readonly steps: readonly Step[];
  readonly csp: readonly CspEntry[];
  /** The check could not run (the page did not load, the browser went away, a timeout). */
  readonly error?: string;
}

export interface SelfTest {
  readonly name: string;
  readonly caught: boolean;
  readonly detail: string;
}

export interface Verdict {
  readonly ok: boolean;
  /** Cases of the real gallery with a problem, an error or an enforced CSP violation. */
  readonly failed: readonly CaseResult[];
  readonly selfTest: readonly SelfTest[];
  /** Report-only violations by `directive · blocked · sample`, with the cases that raised them. */
  readonly reportOnly: ReadonlyMap<string, { count: number; cases: string[] }>;
}

const enforced = (r: CaseResult) => r.csp.filter((v) => !v.report);

/** Whether a real case fails: a pattern problem, an error, or a violation of the site's policy. */
export const caseFails = (r: CaseResult): boolean =>
  r.problems.length > 0 || r.error !== undefined || enforced(r).length > 0;

/**
 * The run's verdict. It passes when no real case fails and every broken fixture was caught: it
 * reported a problem, and did not merely error (an error proves nothing about the check). A run
 * without any broken fixture fails too, so the self-test can't be dropped by accident.
 */
export function verdict(results: readonly CaseResult[]): Verdict {
  const real = results.filter((r) => r.broken === undefined);
  const broken = results.filter((r) => r.broken !== undefined);
  const failed = real.filter(caseFails);
  const selfTest = broken.map((r) => {
    const caught = r.error === undefined && r.problems.length > 0;
    const detail = r.error
      ? `errored: ${r.error}`
      : caught
        ? `caught: ${r.problems[0]}`
        : `passed, so the ${r.pattern} check cannot see ${r.broken}`;
    return { name: `${r.pattern}: ${r.broken}`, caught, detail };
  });
  const reportOnly = new Map<string, { count: number; cases: string[] }>();
  for (const r of results)
    for (const v of r.csp.filter((x) => x.report)) {
      const key = [v.directive, v.blocked || "inline", v.sample].filter(Boolean).join(" · ");
      const entry = reportOnly.get(key) ?? { count: 0, cases: [] };
      entry.count++;
      const where = `${r.label} (${r.mode})`;
      if (!entry.cases.includes(where)) entry.cases.push(where);
      reportOnly.set(key, entry);
    }
  const ok = failed.length === 0 && selfTest.length > 0 && selfTest.every((s) => s.caught);
  return { ok, failed, selfTest, reportOnly };
}
