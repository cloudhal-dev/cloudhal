/**
 * The Site Worker's source maps, which keep stack traces in Workers Logs readable. Adapter 14 turns
 * them on by itself, from `observability` in `wrangler.jsonc`; adapter 15 never sees that setting
 * (RFC-0062 §1: the generated `cloudflare.config.ts` has four fields), so its builds had none.
 *
 * In `configEnvironment`, because Astro drops an `environments.ssr.build.sourcemap` it is given,
 * and because it runs after the Cloudflare plugin's own `config` hook has decided. `own` is the
 * theme's `vite.build.sourcemap`, which wins, as it does in adapter 14.
 */
export function workerSourceMaps(own: boolean | "inline" | "hidden" | undefined) {
  return {
    name: "cloudhal:worker-source-maps",
    configEnvironment(name: string) {
      return name === "ssr" && own === undefined ? { build: { sourcemap: true } } : undefined;
    },
  };
}
