/**
 * RFC-0052 §7: `cloudhal dev` (`embed-middleware.ts`) and builds (`static-headers.ts`) serve the
 * one registry (`src/client-modules/registry.ts`). The table below is what the two hand lists
 * served before the registry (P2b): every path → the first 12 hex digits of its code's sha256.
 * The registry must serve exactly that until a module's version changes (then add its new path).
 * `chart.1.js` is `chartInner.toString()`, so its bytes follow the loader: `702ef34d2ad3` under
 * Node's type stripping (the CLI, `lock.json`), `7ca8199a97e8` under vitest's transform, pinned
 * here as in `chart.test.ts`. Modules added or moved since (built from `runtime-src`) are listed by
 * the hash `lock.json` pins for them: a moved module's old names serve its current code.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_MODULES, clientModule, servedModules } from "../src/client-modules/registry.ts";
import { onRequest } from "../src/embed-middleware.ts";
import {
  buildShowsLiveSurfaces,
  writeEmbedClient,
  writeSurfaceClient,
} from "../src/static-headers.ts";

const BEFORE: Record<string, readonly string[]> = {
  "710768e8ec66": ["ambient.1"],
  // Catalog 1.1: moved to runtime-src with the current marker's data-current (carousel.4).
  d9a0a536eb46: ["carousel.1", "carousel.2", "carousel.3", "carousel.4"],
  "7ca8199a97e8": ["chart.1"],
  // RFC-0055 §11: submenus close on focus-out and Escape (chrome.3).
  "30cadee621aa": ["chrome.1", "chrome.2", "chrome.3"],
  "4e16f1f898ef": ["embed.1"],
  // RFC-0055 §9: ambient video (motion.6); the old names serve its code.
  "83d9fd25bfbd": Array.from({ length: 6 }, (_, i) => `motion.${i + 1}`),
  "70eba9506ac8": ["overlay.1", "overlay.2"],
  b33e24cf5e81: ["prefs.1"],
  // RFC-0055 §11: search-option parts and data-active (search.2).
  "345c1e6ad3b9": ["search.1", "search.2"],
  // #826: surface.16, the navigate action's URL check is safeHref (surface.15: CheckboxGroup's
  // boxes share one list; surface.14: linear email, daysBetween and age).
  f9fde25a17a1: Array.from({ length: 16 }, (_, i) => `surface.${i + 1}`),
  // RFC-0052 §6 (P3a): the tabs module.
  "899ed06c6154": ["tabs.1"],
  // Catalog 1.1: a static Slider's shown value and its aria-valuetext.
  "9987e28a7cda": ["slider.1"],
  // Catalog 1.2 (RFC-0055 §10): sort buttons on sortable Table headers, and (table.2) the live
  // redraw of a Table's bound rows.
  bfc313db1ece: ["table.1", "table.2"],
  // RFC-0055 §11: the kit's toast region.
  "358a7c80aa7e": ["toast.1"],
  // RFC-0053 §3 (P7e): a Form's JSON posts with a proof of work, or a Turnstile token (#514);
  // RFC-0056 §2–§3 (form.2): the trap beside the form, the consent box, agent-invoked posts and
  // their answer.
  "936fb890245e": ["form.1", "form.2"],
  // RFC-0053 §1 stage C (P8d): a Form's steps.
  "83d1cf77321b": ["stepper.1"],
  // RFC-0056 §4 (phase C): the read-only WebMCP tool search_site.
  "6d37d7abc38f": ["agent-tools.1"],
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

describe("a static build writes the surface modules (RFC-0052 §7)", () => {
  it("when any page loads one the registry serves, a new module included", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ch-build-"));
    const page = (src: string) =>
      writeFile(path.join(dir, "index.html"), `<script type="module" src="${src}"></script>`);
    try {
      await writeFile(path.join(dir, "index.html"), "<p>Home</p>");
      expect(await buildShowsLiveSurfaces(dir)).toBe(false);
      // The player is written by writeEmbedClient, not by the surface modules.
      await page(clientModule("embed").path);
      expect(await buildShowsLiveSurfaces(dir)).toBe(false);
      // A static surface whose only script is a module added after the hand list (P3).
      for (const name of ["tabs", "slider"]) {
        await page(clientModule(name).path);
        expect(await buildShowsLiveSurfaces(dir)).toBe(true);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
