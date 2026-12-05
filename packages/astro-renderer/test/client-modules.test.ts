/**
 * RFC-0052 §7: `cloudhal dev` (`embed-middleware.ts`) and builds (`static-headers.ts`) serve the
 * one registry (`src/client-modules/registry.ts`). The table below is what the two hand lists
 * served before the registry (P2b): every path → the first 12 hex digits of its code's sha256.
 * The registry must serve exactly that until a module's version changes (then add its new path).
 * `chart.1.js` is `chartInner.toString()`, so its bytes follow the loader: `702ef34d2ad3` under
 * Node's type stripping (the CLI, `lock.json`), `7ca8199a97e8` under vitest's transform, pinned
 * here as in `chart.test.ts`. Modules added since (built from `runtime-src`) are listed by the
 * hash `lock.json` pins for them.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_MODULES, servedModules } from "../src/client-modules/registry.ts";
import { onRequest } from "../src/embed-middleware.ts";
import { writeEmbedClient, writeSurfaceClient } from "../src/static-headers.ts";

const BEFORE: Record<string, readonly string[]> = {
  "710768e8ec66": ["ambient.1"],
  "3d22a6c5655f": ["carousel.1", "carousel.2", "carousel.3"],
  "7ca8199a97e8": ["chart.1"],
  "9e579ae46547": ["chrome.1", "chrome.2"],
  "4e16f1f898ef": ["embed.1"],
  a2da3edc05e4: ["motion.1", "motion.2", "motion.3", "motion.4", "motion.5"],
  "70eba9506ac8": ["overlay.1", "overlay.2"],
  b33e24cf5e81: ["prefs.1"],
  "4629ab435f22": ["search.1"],
  c304c0f46e4e: Array.from({ length: 11 }, (_, i) => `surface.${i + 1}`),
  // RFC-0052 §6 (P3a): the tabs module.
  "74262fa33531": ["tabs.1"],
};
const before = new Map(
  Object.entries(BEFORE).flatMap(([hash, names]) =>
    names.map((n) => [`/_cloudhal/${n}.js`, hash] as [string, string]),
  ),
);
const EMBED = "/_cloudhal/embed.1.js";
const sha12 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
const hashes = (m: Map<string, string>) =>
  new Map([...m].map(([p, code]) => [p, sha12(code)] as [string, string]));
const sorted = (m: Map<string, string>) => [...m].sort(([a], [b]) => (a < b ? -1 : 1));

async function written(write: (dir: string) => Promise<void>): Promise<Map<string, string>> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "client-modules-"));
  await write(dir);
  const files = await readdir(path.join(dir, "_cloudhal"));
  const out = new Map<string, string>();
  for (const f of files)
    out.set(`/_cloudhal/${f}`, sha12(await readFile(path.join(dir, "_cloudhal", f), "utf8")));
  return out;
}

describe("the client-module registry (RFC-0052 §7)", () => {
  it("serves the same paths and bytes as the hand lists it replaced", () => {
    expect(sorted(hashes(servedModules()))).toEqual(sorted(before));
  });

  it("has one entry per module, each named by its path", () => {
    const names = CLIENT_MODULES.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    for (const m of CLIENT_MODULES)
      expect(m.path).toMatch(new RegExp(`^/_cloudhal/${m.name}\\.\\d+\\.js$`));
  });

  it("is what cloudhal dev serves", async () => {
    const next = async () => new Response("next", { status: 404 });
    for (const [p, hash] of before) {
      const res = await onRequest({ request: new Request(`http://localhost${p}`) }, next);
      expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
      expect(sha12(await res.text())).toBe(hash);
    }
    const miss = await onRequest(
      { request: new Request("http://localhost/_cloudhal/x.1.js") },
      next,
    );
    expect(miss.status).toBe(404);
  });

  it("is what a build writes: the player only through writeEmbedClient", async () => {
    const rest = new Map([...before].filter(([p]) => p !== EMBED));
    expect(sorted(await written(writeSurfaceClient))).toEqual(sorted(rest));
    expect(sorted(await written(writeEmbedClient))).toEqual([[EMBED, before.get(EMBED)]]);
  });
});
