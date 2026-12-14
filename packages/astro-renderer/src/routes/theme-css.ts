// #826: the site's design settings as `/_cloudhal/theme.<hash>.css` (`../theme-css.ts`), injected
// in kit mode beside the catch-all route, which links it from `KitLayout`.
import config from "virtual:cloudhal/config";
import data from "virtual:cloudhal/theme-data";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { PropsSchema } from "@cloudhal/core-ts/blocks";
import type { APIRoute } from "astro";
import type { GraphSource } from "../graph-source.ts";
import { siteOnly } from "../site-only.ts";
import { themeCssHash, themeCssResponse } from "../theme-css.ts";
import { themeVariables } from "../theme-settings.ts";
import { hookOf } from "../view/theme.ts";

/**
 * The theme's settings schema from the data files (`src/settings.ts`, where every starter keeps
 * it), like the kit's other endpoints, which never load the theme's components. A theme that
 * exported `themeSettings` only from `theme.ts` would get an empty file: the export belongs in
 * `settings.ts`.
 */
const schema = hookOf("themeSettings", data) as PropsSchema | undefined;

async function currentCss(source: GraphSource): Promise<string> {
  return themeVariables(await siteOnly(source), schema).style;
}

/** A static build writes the one current file (none when the settings give no CSS). */
export async function getStaticPaths() {
  const source = await getSource(config);
  if (!source) return [];
  const css = await currentCss(source);
  return css ? [{ params: { hash: await themeCssHash(css) } }] : [];
}

export const GET: APIRoute = async ({ request, params }) => {
  const headers = new Headers();
  const source = await getSource(config, { request, response: { headers } });
  if (!source) return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
  return themeCssResponse(await currentCss(source), params.hash, headers);
};
