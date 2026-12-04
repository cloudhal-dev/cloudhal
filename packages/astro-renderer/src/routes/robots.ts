// RFC-0050 §5: the kit's `/robots.txt` (`kit.routes.robots`), injected in kit mode: the starter's
// `src/pages/robots.txt.ts`, moved into the package.
import config from "virtual:cloudhal/config";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { robotsTxt } from "../feeds.ts";
import { siteOrigin } from "../seo.ts";

export const GET: APIRoute = async ({ request, url }) => {
  const headers = new Headers();
  const source = await getSource(config, { request, response: { headers } });
  headers.set("content-type", "text/plain; charset=utf-8");
  if (!source) return new Response("User-agent: *\nDisallow: /\n", { status: 503, headers });
  return new Response(robotsTxt(siteOrigin(await source.site(), url)), { headers });
};
