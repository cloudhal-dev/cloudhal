/**
 * The platform kit's virtual modules (RFC-0050 §3, §5), served by `cloudhal()`'s Vite plugin.
 * Like `virtual:cloudhal/theme-hooks` they import project files root-relative (`/src/…`), which
 * Vite resolves from the project root in `cloudhal dev`, the static build and the Site Worker
 * build alike: a package component cannot import a project file by a relative path.
 *
 * - `virtual:cloudhal/theme-styles`: the theme's CSS, `src/styles/global.css`, which `KitLayout`
 *   imports. A project without that file gets an empty module and one build warning: the page
 *   then has only `platform.css`, and a theme may still bring its CSS through a slot of its own.
 */
import { existsSync } from "node:fs";
import path from "node:path";

export const THEME_STYLES_ID = "virtual:cloudhal/theme-styles";
export const RESOLVED_THEME_STYLES_ID = `\0${THEME_STYLES_ID}`;
/** The theme's stylesheet, project-relative. */
export const THEME_STYLES = "src/styles/global.css";

/** The warning a project without `src/styles/global.css` gets once per build. */
export const NO_THEME_STYLES = `${THEME_STYLES} is missing: KitLayout draws the page with platform.css only`;

/** The body of `virtual:cloudhal/theme-styles` for the project at `root`, and its warning. */
export function themeStylesModule(root: string): { code: string; warning?: string } {
  return existsSync(path.join(root, THEME_STYLES))
    ? { code: `import "/${THEME_STYLES}";\n` }
    : { code: "export {};\n", warning: NO_THEME_STYLES };
}
