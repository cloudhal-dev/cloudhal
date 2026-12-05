/**
 * RFC-0052 §7: every first-party module served under `/_cloudhal/`, in one list. `cloudhal dev`
 * serves it from memory (`embed-middleware.ts`) and builds write it as static assets
 * (`static-headers.ts`), so the two can't drift apart. Modules still hand-written in `src/*-client.ts`
 * come from `legacy.ts`; modules built from `runtime-src/<name>.ts` by `scripts/runtime-modules.ts`
 * come from `index.generated.ts`. `lock.json` pins each one's version and code hash, and
 * `node scripts/runtime-modules.ts --check` (in `pnpm check`) keeps the three equal.
 *
 * Invariant 6: a served module's bytes never change under the same name, and every old name
 * (`aliases`) keeps resolving, with the current code. Worker-safe: constants only.
 */
import { GENERATED_MODULES } from "./index.generated.ts";
import { LEGACY_MODULES } from "./legacy.ts";

export interface ClientModule {
  /** The module's name: `/_cloudhal/<name>.<version>.js`. */
  readonly name: string;
  /** The current served path. */
  readonly path: string;
  /** Earlier paths, still asked for by cached pages and served with the current code. */
  readonly aliases: readonly string[];
  /** The module's source text, served as `text/javascript`. */
  readonly code: string;
}

/** Every served module, legacy and generated, sorted by name. */
export const CLIENT_MODULES: readonly ClientModule[] = [...LEGACY_MODULES, ...GENERATED_MODULES]
  .slice()
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** Every served path (current names and aliases) → its code. */
export function servedModules(
  modules: readonly ClientModule[] = CLIENT_MODULES,
): Map<string, string> {
  const served = new Map<string, string>();
  for (const m of modules) for (const p of [m.path, ...m.aliases]) served.set(p, m.code);
  return served;
}

/** A served module by name (`tabs` → `/_cloudhal/tabs.<n>.js`); throws for a name not served. */
export function clientModule(name: string): ClientModule {
  const m = CLIENT_MODULES.find((x) => x.name === name);
  if (!m) throw new Error(`no client module named ${name}`);
  return m;
}
