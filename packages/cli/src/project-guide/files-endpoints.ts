/**
 * The endpoints and the middleware of an older project as `cloudhal upgrade --files` moves them
 * (RFC-0050 §5, §8): a kit switch is on only when its files go or are absent (and no route or
 * `public/` file of the owner's answers it); an edited or imported endpoint keeps its switch off,
 * so kit mode never collides with it. An unedited locale middleware goes; kit mode adds its own.
 */
import {
  ASTRO_CONFIG,
  KIT_PATTERNS,
  KIT_SWITCHES,
  type KitRoutes,
  type KitSwitch,
  MIDDLEWARE,
  PUBLIC_TWINS,
  SWITCH_FILES,
} from "./files-layout.ts";
import {
  collision,
  type Forced,
  type KeptFile,
  keptFile,
  type Project,
  released,
} from "./files-project.ts";

export interface Switches {
  readonly routes: KitRoutes;
  readonly remove: string[];
  readonly kept: KeptFile[];
}

/** Each switch and its endpoint files, for kit mode turned on now. */
export function decideSwitches(project: Project, forced: Forced): Switches {
  const routes: Partial<Record<KitSwitch, boolean>> = {};
  const remove: string[] = [];
  const kept: KeptFile[] = [];
  for (const s of KIT_SWITCHES) {
    const files = SWITCH_FILES[s].filter((f) => project.present.has(f));
    const edited = files.filter((f) => !released(project, f));
    const own = KIT_PATTERNS.filter((k) => k.switch === s)
      .map((k) => collision(project, k.pattern))
      .find((p) => p !== undefined);
    const twin = files.length === 0 && project.present.has(PUBLIC_TWINS[s]);
    const importedBy = files.map((f) => forced.keep.get(f)).find((x) => x !== undefined);
    const why = importedBy
      ? `imported by ${importedBy}`
      : edited.length > 0
        ? `edited: ${edited.join(", ")}`
        : own
          ? `your route ${own} answers it`
          : twin
            ? `${PUBLIC_TWINS[s]} answers it`
            : undefined;
    routes[s] = why === undefined;
    if (why === undefined) remove.push(...files);
    else
      for (const f of files) kept.push(keptFile(project, f, `kit.routes.${s} stays off (${why})`));
  }
  return { routes: routes as KitRoutes, remove, kept };
}

/** The endpoints when the config has this command's switches already: on ones move, off stay. */
export function knownSwitches(project: Project, routes: KitRoutes, forced: Forced): Switches {
  const remove: string[] = [];
  const kept: KeptFile[] = [];
  for (const s of KIT_SWITCHES)
    for (const f of SWITCH_FILES[s].filter((p) => project.present.has(p))) {
      const by = forced.keep.get(f);
      if (!routes[s]) kept.push(keptFile(project, f, `kit.routes.${s} is off: it serves it`));
      else if (released(project, f) && !by) remove.push(f);
      else
        kept.push(
          keptFile(
            project,
            f,
            `collides with kit.routes.${s} (${by ? `imported by ${by}` : "edited"}): set it to false in ${ASTRO_CONFIG}`,
          ),
        );
    }
  return { routes, remove, kept };
}

/** The middleware once kit mode is on: an unedited copy goes (kit mode adds it itself). */
export function middleware(
  project: Project,
  forced: Forced,
): { remove: string[]; kept: KeptFile[] } {
  if (!project.present.has(MIDDLEWARE)) return { remove: [], kept: [] };
  const by = forced.keep.get(MIDDLEWARE);
  if (released(project, MIDDLEWARE) && !by) return { remove: [MIDDLEWARE], kept: [] };
  const why = by ? `imported by ${by}` : "edited: it runs before the kit's own locale middleware";
  return { remove: [], kept: [keptFile(project, MIDDLEWARE, why)] };
}
