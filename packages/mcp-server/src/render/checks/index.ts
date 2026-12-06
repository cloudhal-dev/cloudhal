/**
 * The checks, run inside the page (kept as source text: Workers bundlers rename functions, and
 * this must stay self-contained). Returns `PageCheck[]` in `RENDER_CHECK_IDS` order.
 *
 * One async function in the page, assembled from ordered parts that share its locals: the
 * prelude defines the helpers (`add`, `describe`, `visible`, `imgs`, `W`, `H`); the motion part
 * scrolls the page once and defines `frame`, which the navigation and component parts use; the
 * component part ends back at the top, and the agent part (RFC-0056 §2), which needs only the
 * prelude, walks the page again and ends there too. Keep the order.
 *
 * Every part is a `String.raw` template, so a backslash in the page's code (`/\s/`) reaches the
 * page as written: in a plain template `\s` arrives as `s` and `\b` as a control character, and
 * Biome's useless-escape fix deleted the backslash (test/render-script.test.ts checks this).
 */
import { AGENT_CHECKS } from "./agent.ts";
import { COMPONENT_CHECKS } from "./components.ts";
import { CONTENT_CHECKS } from "./content.ts";
import { CONTRAST_CHECKS } from "./contrast.ts";
import { FONT_CHECKS } from "./fonts.ts";
import { LAYOUT_CHECKS } from "./layout.ts";
import { MOTION_CHECKS } from "./motion.ts";
import { NAVIGATION_CHECKS } from "./navigation.ts";
import { PRELUDE } from "./prelude.ts";
import { SCRIPT_CHECKS } from "./scripts.ts";

export const RENDER_CHECK_SCRIPT = [
  "(async () => {",
  PRELUDE,
  LAYOUT_CHECKS,
  CONTRAST_CHECKS,
  CONTENT_CHECKS,
  FONT_CHECKS,
  SCRIPT_CHECKS,
  MOTION_CHECKS,
  NAVIGATION_CHECKS,
  COMPONENT_CHECKS,
  AGENT_CHECKS,
  "  return ids.map((id) => out[id]);",
  "})()",
].join("\n");
