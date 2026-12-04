// @ts-check
import { readFileSync } from "node:fs";
import { cloudhal } from "@cloudhal/astro-renderer/integration";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

/** @type {{ siteId: string; dataDir?: string; media?: { transform?: "cdn-cgi" | "none" }; analytics?: { enabled?: boolean; uniqueVisitors?: boolean; vitalsOneIn?: number; dev?: boolean }; comments?: { available?: boolean } }} */
const project = JSON.parse(readFileSync(new URL("./cloudhal.json", import.meta.url), "utf8"));

/**
 * `CLOUDHAL_TARGET=cloudflare` (set by `cloudhal deploy`) builds the Site Worker: pages render on
 * demand from D1/R2, so publishing never needs a rebuild. Otherwise: local dev + static builds.
 */
const target = process.env.CLOUDHAL_TARGET === "cloudflare" ? "cloudflare" : "node";
const adapter =
  target === "cloudflare"
    ? (await import("@astrojs/cloudflare")).default({ imageService: "passthrough" })
    : undefined;

export default defineConfig({
  output: "static",
  // Sites keep no server-side session state; without this the Cloudflare adapter would add (and
  // wrangler would provision) a SESSION KV namespace the site never uses.
  session: false,
  ...(adapter ? { adapter } : {}),
  integrations: [
    cloudhal({
      siteId: project.siteId,
      dataDir: project.dataDir ?? ".cloudhal",
      target,
      // Responsive images through Cloudflare transformations: opt-in in cloudhal.json (RFC-0004).
      ...(project.media ? { media: project.media } : {}),
      // Cookie-less analytics (RFC-0006) for `cloudhal dev`; the Site Worker reads its vars instead.
      ...(project.analytics ? { analytics: project.analytics } : {}),
      // Reader comments (RFC-0007): `comments.available: false` removes them from the deployment.
      ...(project.comments ? { comments: project.comments } : {}),
      // Kit mode (RFC-0050 §5): the package serves the pages (`[...path]`), the layout, the locale
      // middleware and these endpoints, each at the root and per path where it has one.
      kit: { routes: { rss: true, llms: true, search: true, sitemap: true, robots: true } },
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
