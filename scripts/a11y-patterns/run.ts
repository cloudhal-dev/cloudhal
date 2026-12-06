/**
 * RFC-0052 §8's Chrome tier: one run. Plans the pages, serves them, launches Chrome, and checks
 * each pattern case in each mode, then each broken fixture; collects problems (render_page's
 * agent checks among them, RFC-0056 §2), the steps' ARIA diffs and the page's CSP violations.
 * Opens one page at a time (CI runners are small).
 */
import { agentProblems } from "./agent.ts";
import { type Browser, launchBrowser, openTab } from "./browser.ts";
import { caseName, modeName, type PlannedPage, plan } from "./cases.ts";
import { createContext, stopped } from "./context.ts";
import { PATTERNS } from "./patterns/index.ts";
import { routes, serve } from "./server.ts";
import type { CaseResult, CspEntry } from "./verdict.ts";

/** How long one case in one mode may take before it counts as an error. */
const CASE_MS = 60_000;

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000} s`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Checks one page: opens it, runs its pattern, and reads the CSP violations it raised. */
async function checkPage(browser: Browser, origin: string, page: PlannedPage): Promise<CaseResult> {
  const label = caseName(page.pc);
  const base = {
    pattern: page.pc.pattern,
    label,
    mode: modeName(page.mode),
    ...(page.broken ? { broken: page.broken.breaks } : {}),
  };
  const tab = await openTab(browser, origin + page.path, { scheme: page.mode.scheme });
  const ctx = createContext(tab, page.mode.dir === "rtl");
  let error: string | undefined;
  try {
    // RFC-0056 §2: the page as a browser agent reads it, before any key moves it (real cases
    // only, so a broken fixture is caught by its own pattern).
    if (!page.broken) for (const p of await agentProblems(tab)) ctx.problems.add(p);
    await withTimeout(PATTERNS[page.pc.pattern](ctx), CASE_MS, `${label} (${base.mode})`);
  } catch (e) {
    if (e !== stopped) error = e instanceof Error ? e.message : String(e);
  }
  let csp: CspEntry[] = [];
  try {
    csp = await tab.call<CspEntry[]>("csp");
  } catch (e) {
    error ??= `could not read the page's CSP violations: ${e instanceof Error ? e.message : String(e)}`;
  }
  await tab.close();
  return {
    ...base,
    problems: [...ctx.problems],
    steps: ctx.steps,
    csp,
    ...(error === undefined ? {} : { error }),
  };
}

/** Runs every planned page and returns the results, real cases first, broken fixtures last. */
export async function runPatterns(
  log: (line: string) => void = console.log,
): Promise<CaseResult[]> {
  const { pages, scripts } = plan();
  const server = await serve(routes(new Map(pages.map((p) => [p.path, p.html])), scripts));
  let browser: Browser | undefined;
  const results: CaseResult[] = [];
  try {
    browser = await launchBrowser();
    for (const page of pages) {
      let result: CaseResult;
      try {
        result = await checkPage(browser, server.origin, page);
      } catch (e) {
        result = {
          pattern: page.pc.pattern,
          label: caseName(page.pc),
          mode: modeName(page.mode),
          ...(page.broken ? { broken: page.broken.breaks } : {}),
          problems: [],
          steps: [],
          csp: [],
          error: e instanceof Error ? e.message : String(e),
        };
      }
      const tag = page.broken ? `broken ${page.broken.name}` : result.pattern;
      const state = result.error
        ? `error: ${result.error}`
        : `${result.problems.length} problem(s)`;
      log(`${tag} · ${result.label} · ${result.mode}: ${state}`);
      results.push(result);
    }
  } finally {
    await browser?.close().catch(() => {});
    await server.close();
  }
  return results;
}
