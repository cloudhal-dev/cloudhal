/**
 * #826: the design settings as `/_cloudhal/theme.<hash>.css` instead of an inline `<style>`
 * (`src/theme-css.ts`, the kit route `src/routes/theme-css.ts`, `KitLayout`'s link), so kit mode's
 * `SITE_CSP` (`style-src 'self'`) needs no inline style.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { PropsSchema } from "@cloudhal/core-ts/blocks";
import { describe, expect, it } from "vitest";
import {
  THEME_CSS_PREFIX,
  themeCssHash,
  themeCssHref,
  themeCssResponse,
} from "../src/theme-css.ts";
import { themeVariables } from "../src/theme-settings.ts";

const SCHEMA: PropsSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    brand: { type: "string", format: "color", default: "#2563eb" },
    font: { type: "string", enum: ["sans", "serif"], default: "sans" },
  },
};

const css = themeVariables(
  { theme: { name: "blog", config: { brand: "#FF0000" } } } as never,
  SCHEMA,
).style;

describe("the theme file's name", () => {
  it("is the first 16 hex digits of the CSS's SHA-256", async () => {
    expect(css.startsWith(":root{--ch-brand:#ff0000;")).toBe(true);
    const sha = createHash("sha256").update(css).digest("hex").slice(0, 16);
    expect(await themeCssHash(css)).toBe(sha);
    expect(await themeCssHref(css)).toBe(`${THEME_CSS_PREFIX}${sha}.css`);
    expect(await themeCssHref(css)).toMatch(/^\/_cloudhal\/theme\.[0-9a-f]{16}\.css$/);
  });

  it("changes with the settings and is drawn only when there is CSS", async () => {
    const other = themeVariables(
      { theme: { name: "blog", config: { brand: "#00ff00" } } } as never,
      SCHEMA,
    ).style;
    expect(await themeCssHash(other)).not.toBe(await themeCssHash(css));
    expect(await themeCssHref("")).toBeUndefined();
  });
});

describe("the theme file's answer", () => {
  const sourceHeaders = () =>
    new Headers({
      "cache-control": "public, max-age=0, must-revalidate",
      "cloudflare-cdn-cache-control": "public, max-age=31536000",
      "cache-tag": "cloudhal-site-site_1",
    });

  it("asked by its own name: the CSS, immutable for browsers, the edge as the source set it", async () => {
    const res = await themeCssResponse(css, await themeCssHash(css), sourceHeaders());
    expect(await res.text()).toBe(css);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("cloudflare-cdn-cache-control")).toBe("public, max-age=31536000");
    expect(res.headers.get("cache-tag")).toBe("cloudhal-site-site_1");
  });

  it("asked by an old name (a page cached before a change): the current CSS, stored nowhere", async () => {
    const res = await themeCssResponse(css, "0000000000000000", sourceHeaders());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(css);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
  });

  it("in a preview: the draft's CSS, never cached", async () => {
    const headers = new Headers({
      "cache-control": "private, no-store",
      "x-cloudhal-mode": "preview",
    });
    const res = await themeCssResponse(css, await themeCssHash(css), headers);
    expect(await res.text()).toBe(css);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("with no settings CSS: an empty file, stored nowhere", async () => {
    const res = await themeCssResponse("", "0000000000000000", new Headers());
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("kit components draw no inline style (#826)", () => {
  const dir = path.join(import.meta.dirname, "../src/components");
  const files = readdirSync(dir).filter((f) => f.endsWith(".astro"));

  /** The component's template: what follows its frontmatter. */
  const template = (file: string) => {
    const text = readFileSync(path.join(dir, file), "utf8");
    return text.startsWith("---") ? text.slice(text.indexOf("\n---", 3) + 4) : text;
  };

  it.each(files)("%s has no <style> element", (file) => {
    expect(template(file)).not.toMatch(/<style[\s>]/);
  });

  it("KitLayout links the settings' file where the inline style was", () => {
    const layout = readFileSync(path.join(dir, "KitLayout.astro"), "utf8");
    expect(layout).toContain("const themeCss = await themeCssHref(look.style);");
    expect(layout).toContain('{themeCss && <link rel="stylesheet" href={themeCss} />}');
  });
});
