/**
 * Astro ≥6.3 caches `getStaticPaths()` results across dev requests, so pages added to the graph
 * would not get routes until a restart. Watch the data directory (SQLite writes go to the WAL
 * file, hence the directory, not just data.db) and clear the route cache the same way Astro's
 * content layer does: the `astro:content-changed` HMR event plus a full reload.
 */
import type { AstroIntegration } from "astro";

type ServerSetup = NonNullable<AstroIntegration["hooks"]["astro:server:setup"]>;
type DevServer = Parameters<ServerSetup>[0]["server"];

export function watchDataDir(server: DevServer, dataDir: string): void {
  const dir = dataDir.replace(/\/$/, "");
  server.watcher.add(dir);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onChange = (file: string) => {
    if (!file.startsWith(dir)) return;
    // the local comments key (created on the first comment request) is not content
    if (file.endsWith("/comments.key")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const env of Object.values(server.environments)) {
        env.hot.send("astro:content-changed", {});
      }
      server.hot.send({ type: "full-reload" });
    }, 100);
  };
  server.watcher.on("change", onChange);
  server.watcher.on("add", onChange);
}
