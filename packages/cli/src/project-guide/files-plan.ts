/**
 * `cloudhal upgrade --files`'s plan (RFC-0050 §8): what moves a project of the older release
 * layout to kit mode, decided from the project's files and the starter index alone, so
 * `--dry-run` prints exactly what a run does.
 *
 * - The route unit moves only whole: every file of it present is a released copy, the catch-all
 *   route is there, nothing that stays imports one of them, no route of the owner's answers
 *   `/[...path]`, and `kit` can be added to `astro.config.mjs` (or is there with this command's
 *   switches). Then it is removed with the middleware and the unedited endpoints, and `kit` is
 *   added; a switch is on only when its files are removed or absent. Otherwise nothing route-
 *   related moves, kit mode stays off, and `.cloudhal-new` copies show the target.
 * - The CSS moves only in kit mode (now, or already), because `platform.css` is written for the
 *   kit's markup: unedited package stylesheets go, edited ones stay and are imported by the new
 *   short `global.css`. An edited `global.css` is not rewritten: it gets a `.cloudhal-new` copy.
 * - A file that something staying imports is kept (with its whole unit, or its switch's pair).
 * - No user-zone file is ever written (invariant 5): only platform paths, `.cloudhal-new` copies.
 */
import {
  type ConfigState,
  configState,
  kitSnippet,
  themeSnippet,
  withKit,
} from "./files-config.ts";
import { featureImports, inLineEndingsOf, thinGlobalCss } from "./files-css.ts";
import { decideSwitches, knownSwitches, middleware } from "./files-endpoints.ts";
import { importers } from "./files-imports.ts";
import {
  ASTRO_CONFIG,
  BASE_LAYOUT,
  FONT_FALLBACKS_CSS,
  FONTS_CSS,
  GLOBAL_CSS,
  type KitRoutes,
  PLATFORM_CSS,
  ROUTE_FILE,
  ROUTE_UNIT,
  SITE_CSS,
  THEME_CSS,
  THEME_FILE,
} from "./files-layout.ts";
import {
  collision,
  type FileWrite,
  type Forced,
  type KeptFile,
  keptFile,
  type Project,
  released,
  sorted,
} from "./files-project.ts";
import { platformReleases } from "./site-css.ts";

export { readProject } from "./files-project.ts";
export type { FileWrite, KeptFile };

export interface FilesPlan {
  readonly unit: {
    /** `migrate`: removed now; `keep`: it stays and kit mode stays off; `absent`: none left. */
    readonly state: "migrate" | "keep" | "absent";
    readonly why: readonly string[];
  };
  readonly kit: {
    /** `add`: written into astro.config.mjs now; `on`: there already; `off`: not turned on. */
    readonly state: "add" | "on" | "off";
    /** The switches (as added, as found, or, when off, as the move would set them). */
    readonly routes: KitRoutes | null;
  };
  /** `migrate`: CSS moved now; `done`: nothing left to move; `skip`: not moved (see notes). */
  readonly css: "migrate" | "done" | "skip";
  /** Platform files removed, sorted. */
  readonly remove: readonly string[];
  /** Platform files rewritten: `astro.config.mjs`, `src/styles/global.css`. */
  readonly write: readonly FileWrite[];
  /** `<path>.cloudhal-new` copies of what an edited file would become. */
  readonly copies: readonly FileWrite[];
  readonly kept: readonly KeptFile[];
  /** Snippets the owner adds: the kit option (a config this command cannot patch), defineTheme. */
  readonly snippets: { readonly kit?: string; readonly theme?: string };
  readonly notes: readonly string[];
}

/** Why the route unit cannot move now, or `undefined` when it can. */
function unitBlocker(project: Project, config: ConfigState, forced: Forced): string | undefined {
  if (!project.present.has(ROUTE_FILE))
    return `${ROUTE_FILE} is missing: routes of your own serve the pages`;
  const edited = ROUTE_UNIT.filter((f) => project.present.has(f) && !released(project, f));
  if (edited.length > 0) return `edited: ${edited.join(", ")}`;
  if (forced.unit) return forced.unit;
  const own = collision(project, "/[...path]");
  if (own) return `your route ${own} answers /[...path] too`;
  if (config.kind === "kit-own")
    return `${ASTRO_CONFIG} configures kit itself: remove the unit by hand, or drop that kit option and run again`;
  if (config.kind === "unpatchable")
    return `${ASTRO_CONFIG} cannot be patched safely (${config.why})`;
  return undefined;
}

interface CssPlan {
  readonly state: FilesPlan["css"];
  readonly remove: string[];
  readonly kept: KeptFile[];
  /** The new global.css (written when `migrate`, else a `.cloudhal-new` copy when it differs). */
  readonly global?: string;
  readonly note?: string;
}

/** The CSS move: unedited package stylesheets out, a short global.css in. */
async function decideCss(project: Project, forced: Forced): Promise<CssPlan> {
  if (!project.present.has(GLOBAL_CSS))
    return { state: "skip", remove: [], kept: [], note: `no ${GLOBAL_CSS}: no CSS moved` };
  const old = await project.text(GLOBAL_CSS);
  const remove: string[] = [];
  const kept: KeptFile[] = [];
  const stays = new Set<string>();
  for (const f of PLATFORM_CSS.filter((p) => project.present.has(p))) {
    const why = forced.keep.get(f);
    if (why) kept.push(keptFile(project, f, `imported by ${why}`));
    else if (released(project, f)) remove.push(f);
    else {
      stays.add(f);
      kept.push(keptFile(project, f, "edited: imported by the new global.css"));
    }
  }
  const order = featureImports(old.replaceAll("\r\n", "\n"));
  const features = [...order, ...THEME_CSS, ...stays].filter(
    (f, i, all) =>
      all.indexOf(f) === i && (stays.has(f) || (THEME_CSS.includes(f) && project.present.has(f))),
  );
  const text = inLineEndingsOf(
    old,
    thinGlobalCss({
      fonts: project.present.has(FONTS_CSS),
      fallbacks: project.present.has(FONT_FALLBACKS_CSS),
      site: project.present.has(SITE_CSS),
      features,
    }),
  );
  if (text === old && remove.length === 0) return { state: "done", remove, kept };
  if (!released(project, GLOBAL_CSS) && text !== old)
    return {
      state: "skip",
      remove: [],
      kept: [],
      global: text,
      note: `${GLOBAL_CSS} is edited: it stays, with the package stylesheets it imports; ${GLOBAL_CSS}.cloudhal-new shows the short one`,
    };
  return { state: "migrate", remove, kept, global: text };
}

/** The theme snippet, when `theme.ts` names no templates yet. */
async function themeAdvice(project: Project): Promise<string | undefined> {
  if (!project.present.has(THEME_FILE)) return undefined;
  const text = await project.text(THEME_FILE);
  if (text.includes("templates")) return undefined;
  return themeSnippet((p) => project.present.has(p), {
    components: text.includes("export const components"),
    blocks: text.includes("export const blocks"),
  });
}

interface Decided {
  remove: string[];
  write: FileWrite[];
  copies: FileWrite[];
  kept: KeptFile[];
  notes: string[];
}

/** The CSS move (kit mode on) or its preview (the unit stays), into `out`. */
async function addCss(
  project: Project,
  forced: Forced,
  kitOn: boolean,
  out: Decided,
): Promise<FilesPlan["css"]> {
  const css = await decideCss(project, forced);
  if (css.note) out.notes.push(css.note);
  if (!kitOn) {
    if (css.global !== undefined && css.state !== "done")
      out.copies.push({ path: `${GLOBAL_CSS}.cloudhal-new`, content: css.global });
    if (css.state !== "done")
      out.notes.push(
        "the CSS moves with the route unit: kit mode's platform.css is written for its markup",
      );
    return css.state === "done" ? "done" : "skip";
  }
  out.kept.push(...css.kept);
  if (css.state === "skip" && css.global !== undefined)
    out.copies.push({ path: `${GLOBAL_CSS}.cloudhal-new`, content: css.global });
  if (css.state !== "migrate") return css.state;
  out.remove.push(...css.remove);
  if (css.global !== undefined) out.write.push({ path: GLOBAL_CSS, content: css.global });
  if (!project.present.has(SITE_CSS))
    out.notes.push(
      `no ${SITE_CSS}: the new global.css does not import it; \`npx cloudhal doctor --fix\` writes it and names the import to add`,
    );
  return "migrate";
}

type KitState = FilesPlan["kit"]["state"];
type UnitState = FilesPlan["unit"]["state"];

/** The route unit's state, its blocker, and its files in `out`. */
function addUnit(
  project: Project,
  config: ConfigState,
  forced: Forced,
  out: Decided,
): { unit: UnitState; blocker?: string } {
  const present = ROUTE_UNIT.filter((p) => project.present.has(p));
  if (present.length === 0) return { unit: "absent" };
  const blocker = unitBlocker(project, config, forced);
  if (!blocker) {
    out.remove.push(...present);
    return { unit: "migrate" };
  }
  for (const p of present)
    out.kept.push(
      keptFile(
        project,
        p,
        released(project, p) ? `stays with the unit (${blocker})` : "edited: the whole unit stays",
      ),
    );
  out.notes.push(
    `to move later: carry your edits into the hooks named below, delete the six files of the unit (${ROUTE_FILE}, ${BASE_LAYOUT} and the four chrome components) and add kit to ${ASTRO_CONFIG} (${ASTRO_CONFIG}.cloudhal-new has it), then run cloudhal upgrade --files again for the rest`,
  );
  return { unit: "keep", blocker };
}

/** Kit mode's state, with the endpoints, the middleware and the config, into `out`. */
function addRoutes(
  project: Project,
  o: { config: ConfigState; configText: string | undefined; forced: Forced; unit: UnitState },
  out: Decided,
): { kit: KitState; routes: KitRoutes | null } {
  const { config, configText, forced, unit } = o;
  const fresh = decideSwitches(project, forced);
  if (unit === "keep" && config.kind === "patchable" && configText !== undefined)
    out.copies.push({
      path: `${ASTRO_CONFIG}.cloudhal-new`,
      content: withKit(configText, fresh.routes),
    });
  if (config.kind === "kit-own" || config.kind === "kit") {
    if (config.kind === "kit") {
      const known = knownSwitches(project, config.routes, forced);
      out.remove.push(...known.remove);
      out.kept.push(...known.kept);
    }
    if (unit === "keep")
      out.notes.push(
        `${ASTRO_CONFIG} turns kit on while ${ROUTE_FILE} is there: the build fails on that collision until one of them goes`,
      );
    addMiddleware(project, forced, out);
    return { kit: "on", routes: config.kind === "kit" ? config.routes : null };
  }
  if (unit !== "migrate") {
    if (unit === "absent")
      out.notes.push(
        "no route unit and no kit option: the project serves its pages itself; nothing moves",
      );
    return { kit: "off", routes: fresh.routes };
  }
  out.remove.push(...fresh.remove);
  out.kept.push(...fresh.kept);
  addMiddleware(project, forced, out);
  if (configText !== undefined)
    out.write.push({ path: ASTRO_CONFIG, content: withKit(configText, fresh.routes) });
  return { kit: "add", routes: fresh.routes };
}

function addMiddleware(project: Project, forced: Forced, out: Decided): void {
  const m = middleware(project, forced);
  out.remove.push(...m.remove);
  out.kept.push(...m.kept);
}

/** One plan for the constraints in `forced`. */
async function decide(
  project: Project,
  config: ConfigState,
  configText: string | undefined,
  forced: Forced,
): Promise<FilesPlan> {
  const out: Decided = { remove: [], write: [], copies: [], kept: [], notes: [] };
  const { unit, blocker } = addUnit(project, config, forced, out);
  const { kit, routes } = addRoutes(project, { config, configText, forced, unit }, out);
  const css = await addCss(project, forced, kit !== "off", out);
  const theme = kit !== "off" || unit === "keep" ? await themeAdvice(project) : undefined;
  const snippet =
    config.kind === "unpatchable" && unit === "keep" && routes ? kitSnippet(routes) : undefined;
  return {
    unit: { state: unit, why: blocker ? [blocker] : [] },
    kit: { state: kit, routes },
    css,
    remove: sorted(out.remove),
    write: out.write,
    copies: out.copies,
    kept: [...out.kept].sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path))),
    snippets: { ...(snippet ? { kit: snippet } : {}), ...(theme ? { theme } : {}) },
    notes: out.notes,
  };
}

/** The plan for `project`: decided again until nothing that stays imports what goes. */
export async function planFiles(project: Project): Promise<FilesPlan> {
  const configText = project.present.has(ASTRO_CONFIG)
    ? await project.text(ASTRO_CONFIG)
    : undefined;
  const isReleased = (t: string) =>
    platformReleases(ASTRO_CONFIG, new TextEncoder().encode(t), project.starter).length > 0;
  const config: ConfigState =
    configText === undefined
      ? { kind: "unpatchable", why: "it is missing" }
      : configState(configText.replaceAll("\r\n", "\n"), isReleased);
  const forced: Forced = { keep: new Map() };
  for (let round = 0; round < 64; round++) {
    const plan = await decide(project, config, configText, forced);
    const goes = new Set(plan.remove);
    const staying = [...project.present].filter(
      (p) => p.startsWith("src/") && !goes.has(p) && !plan.write.some((w) => w.path === p),
    );
    const found = await importers(project.dir, staying, plan.remove);
    if (found.size === 0) return plan;
    for (const [target, by] of found) {
      const names = by.join(", ");
      if (ROUTE_UNIT.includes(target)) forced.unit ??= `${target} is imported by ${names}`;
      else forced.keep.set(target, names);
    }
  }
  throw new Error("upgrade --files: the plan did not settle (imports between platform files)");
}
