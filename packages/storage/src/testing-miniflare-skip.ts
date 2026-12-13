/**
 * #824 (part of #814): one named switch that skips the Miniflare halves (Miniflare D1 and Durable
 * Object SQLite) of the test suites, for a contributor's first setup run on a slow machine. The
 * better-sqlite3 halves keep running; CI never sets it. With the switch off nothing changes: the
 * halves register as before, with the same names.
 */
import { describe } from "vitest";

export const MINIFLARE_SKIP_ENV = "CLOUDHAL_TEST_SKIP_MINIFLARE";

/** True when `CLOUDHAL_TEST_SKIP_MINIFLARE=1`; false where there is no `process` (workerd). */
export function miniflareSkipped(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  return env?.[MINIFLARE_SKIP_ENV] === "1";
}

/** The suffix a skipped Miniflare test or suite carries in its title, naming the switch. */
export const MINIFLARE_SKIP_NOTE = `skipped: ${MINIFLARE_SKIP_ENV}=1 (contributor setup run; CONTRIBUTING.md, #814)`;

/**
 * Registers a Miniflare half. With the switch on, registers it inside `describe.skip` with the
 * switch in the title (its hooks never run, so no Miniflare starts); with it off, calls `register`
 * directly, so names and registration are unchanged.
 */
export function onMiniflare(label: string, register: () => void): void {
  if (miniflareSkipped()) describe.skip(`${label} — ${MINIFLARE_SKIP_NOTE}`, register);
  else register();
}
