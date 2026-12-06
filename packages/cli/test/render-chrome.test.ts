/**
 * RFC-0021 §4: render_page's checks in the local Chrome, on a page with one of each problem.
 * Skipped where this machine has no Chrome (set CHROME_PATH).
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { renderPage } from "@cloudhal/mcp-server/render";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAROUSEL_SCRIPT } from "../../astro-renderer/src/carousel-client.ts";
import { code as TABS_MODULE } from "../../astro-renderer/src/client-modules/tabs.generated.ts";
import { renderPagePreview } from "../../astro-renderer/src/preview.ts";
import { chromeRenderer, findChrome, localRender } from "../src/render-chrome.ts";

const chrome = findChrome();

const PAGE = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
<style>body{margin:0;font:16px/1.5 sans-serif}.wide{width:1600px}.low{color:#bbb}.hero{background:#111;color:#fff;padding:40px}</style></head><body>
<section data-section-id="sec_hero" class="hero"><h2 data-component-id="c_title">A page without a level-1 heading</h2><p>White on black is fine.</p></section>
<section data-section-id="sec_wide"><div class="wide" data-component-id="c_wide">Too wide</div></section>
<section data-section-id="sec_imgs"><img src="missing.png"><img src="missing-too.png" alt="A missing picture"></section>
<section data-section-id="sec_low"><p class="low">Light grey text on white.</p><h4>Skips a level</h4>
<nav><a href="/a" style="font-size:10px">a</a> <a href="/b" style="font-size:10px">b</a></nav></section>
<section data-section-id="sec_form"><label>Weight <input type="number"></label><input type="text" placeholder="Name"></section>
<section data-section-id="sec_empty"></section>
<section data-section-id="sec_long"><p style="max-width:1400px">${"A sentence that goes on for a while. ".repeat(40)}</p></section>
</body></html>`;

describe.skipIf(!chrome)("render_page checks in Chrome", () => {
  let dir: string;
  // One Chrome for every test here, started before them with the launch's own budget (#207): a
  // cold start on a busy CI runner can take most of a minute, which must not eat a render's 50 s.
  // Chrome that cannot start at all still fails every test, with the launch error.
  let renderer: ReturnType<typeof chromeRenderer>;
  beforeAll(async () => {
    renderer = chromeRenderer(chrome as string, { idleMs: 300_000, startMs: 45_000 });
    await (await renderer.session()).close();
  }, 200_000);
  afterAll(async () => {
    renderer?.stop();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("finds each problem and names the section and component", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-render-test-"));
    const file = path.join(dir, "page.html");
    await writeFile(file, PAGE);
    const r = await renderPage(
      renderer,
      pathToFileURL(file).href,
      // Two widths, full page: the 20 s default is tight on a loaded CI runner (#35).
      { widths: [1440, 390], fullPage: true, timeoutMs: 50_000 },
    );
    const check = (id: string) => r.checks.find((c) => c.id === id);
    expect(r.shots.map((s) => s.width)).toEqual([1440, 390]);
    expect(r.shots.every((s) => s.images.length >= 1 && s.images[0]?.[0] === 0xff)).toBe(true);
    expect(check("overflow-x")?.examples[0]).toMatch(
      /^@1440: section sec_wide component c_wide div\.wide "Too wide" — 160 px past the edge$/,
    );
    expect(check("img-alt")).toMatchObject({ count: 2, widths: [1440, 390] });
    expect(check("img-broken")).toMatchObject({ count: 4 });
    expect(check("heading-order")?.examples).toEqual(
      expect.arrayContaining([
        "@1440: the page — no level-1 heading",
        '@1440: section sec_low h4 "Skips a level" — h2 → h4 skips a level',
      ]),
    );
    expect(check("contrast")?.examples[0]).toMatch(
      /section sec_low p\.low .* — 1\.\d:1, needs 4\.5:1/,
    );
    expect(check("empty-section")?.examples[0]).toBe(
      "@1440: section sec_empty section — no text or media",
    );
    expect(check("tap-target")).toMatchObject({ widths: [390] });
    expect(check("long-line")).toMatchObject({ widths: [1440] });
    expect(check("input-label")?.examples[0]).toMatch(/^@1440: section sec_form input — no label/);
    expect(check("input-label")?.count).toBe(2);
    expect(check("overflow-x")?.widths).toEqual([1440, 390]);
    // RFC-0025: no skip link, no header, main or footer, and two unnamed menus.
    expect(check("skip-link")?.examples[0]).toMatch(/not a link to the main content/);
    expect(check("landmarks")?.examples).toEqual(
      expect.arrayContaining(["@1440: the page — 0 page headers (one is right)"]),
    );
  }, 120_000);

  it("checks the chrome: skip link, landmarks, a transparent header's contrast, focus under it", async () => {
    dir ??= await mkdtemp(path.join(os.tmpdir(), "cloudhal-render-test-"));
    const links = Array.from(
      { length: 30 },
      (_, i) => `<p><a href="#x${i}">Link ${i}</a></p>`,
    ).join("");
    const bad = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
<style>body{margin:0;font:16px/1.5 sans-serif}header{position:sticky;top:0;height:80px;color:#eee}header a{color:inherit}
header[data-ch-scrolled]{background:#fff}.band{background:#fafafa;padding:120px 20px}</style></head><body>
<a href="#nowhere">Skip</a><header data-transparent><nav><a href="/">Home</a></nav><nav><a href="/b">B</a></nav></header>
<main id="main"><div class="band"><h1>Title</h1></div>${links}</main><footer>f</footer></body></html>`;
    const good = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
<style>html{scroll-padding-top:96px}body{margin:0;font:16px/1.5 sans-serif}.skip{position:absolute;left:-999px}
header{position:sticky;top:0;height:80px;color:#fff;margin-bottom:-80px}header a{color:inherit}.band{background:#111;color:#fff;padding:120px 20px}</style></head><body>
<a class="skip" href="#main">Skip to content</a><header data-transparent><nav aria-label="Main"><a href="/">Home</a></nav><nav aria-label="Second"><a href="/b">B</a></nav></header>
<main id="main"><div class="band"><h1>Title</h1></div>${links}</main><footer>f</footer></body></html>`;
    const run = async (name: string, html: string, widths: (1440 | 768 | 390)[] = [1440]) => {
      const file = path.join(dir, name);
      await writeFile(file, html);
      const r = await renderPage(renderer, pathToFileURL(file).href, {
        widths,
        fullPage: false,
        timeoutMs: 50_000,
      });
      return (id: string) => r.checks.find((c) => c.id === id);
    };
    const b = await run("bad.html", bad);
    expect(b("skip-link")?.examples[0]).toMatch(/points at|not a link/);
    expect(b("landmarks")?.examples).toEqual(
      expect.arrayContaining([expect.stringMatching(/a menu without a name/)]),
    );
    expect(b("header-contrast")?.examples[0]).toMatch(/1\.\d:1 over the first band, needs 4\.5:1/);
    expect(b("focus-obscured")?.count).toBeGreaterThan(0);
    const g = await run("good.html", good);
    for (const id of ["skip-link", "landmarks", "header-contrast", "focus-obscured"])
      expect(g(id)).toMatchObject({ ok: true });
    // RFC-0025 §3: overlays opened through their triggers.
    const overlays = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
<style>body{margin:0;font:16px/1.5 sans-serif}.ch-dialog,.ch-popover{background:#fff;color:#111}.pale{color:#ddd}</style></head><body>
<a href="#main">Skip</a><header>h</header><main id="main"><h1>Overlays</h1><section data-section-id="sec_o">
<button command="show-modal" commandfor="ok">Open</button>
<dialog id="ok" class="ch-dialog" closedby="any"><h2>Fine</h2><button command="close" commandfor="ok">Close</button></dialog>
<dialog id="lost" class="ch-dialog"><h2>Nobody opens me</h2></dialog>
<button popovertarget="pop">More</button><div id="pop" popover="auto" class="ch-popover"><p class="pale">Pale text</p></div>
</section></main><footer>f</footer></body></html>`;
    const o = await run("overlays.html", overlays);
    expect(o("overlay-open")?.examples).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/dialog#lost .* nothing on the page opens it/),
        expect.stringMatching(/Pale text.* inside the overlay, needs 4\.5:1/),
      ]),
    );
    expect(o("overlay-open")?.count).toBe(2);
    // RFC-0027: carousels named, a hero's first slide not lazy, the others lazy.
    const carousels = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"></head><body>
<a href="#main">Skip</a><header>h</header><main id="main"><h1>C</h1>
<section role="region" aria-roledescription="carousel" aria-label="Our carousel" data-variant="hero">
<div role="group" aria-roledescription="slide" aria-label="1 of 2"><img src="a.png" alt="A" loading="lazy" width="10" height="10"></div>
<div role="group" aria-roledescription="slide"><img src="b.png" alt="B" width="10" height="10"></div></section>
<section class="ch-carousel" role="region" aria-roledescription="Karussell" aria-label="Neues Karussell">
<div class="ch-carousel__slide" role="group" aria-roledescription="Folie"><p>x</p></div></section>
<section data-slot="carousel" role="region" aria-roledescription="Karussell" aria-label="Teams">
<div data-slot="carousel-slide" role="group" aria-roledescription="Folie" aria-label="1 von 1">
<section data-slot="carousel" role="region" aria-roledescription="Karussell" aria-label="Zitate">
<div data-slot="carousel-slide" role="group" aria-roledescription="Folie"><p>y</p></div></section></div></section>
</main><footer>f</footer></body></html>`;
    const k = await run("carousels.html", carousels);
    // #413: found by its classes in any language; its name repeats its role description.
    // RFC-0052 §5: a theme's carousel with slots and no ch- classes is found too, and a carousel
    // inside a slide owns its slides: its unnamed slide counts once, not again for the outer one.
    expect(k("carousel-label")?.count).toBe(5);
    expect(k("carousel-label")?.examples).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/its name says carousel/),
        expect.stringMatching(/a slide without a name/),
      ]),
    );
    expect(k("carousel-lcp")?.examples).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/the first hero slide's image is lazy/),
        expect.stringMatching(/slide 2's image loads before anyone sees it/),
      ]),
    );
    // RFC-0027 27b: without the module, arrows stay hidden and Tab reaches slides out of view;
    // with it, neither. (A classic script here: Chrome loads no module from file://.)
    await writeFile(path.join(dir, "carousel.js"), CAROUSEL_SCRIPT.code);
    const hero = (
      module: string,
    ) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
<style>.ch-carousel__track{display:grid;grid-auto-flow:column;grid-auto-columns:100%;overflow-x:auto}.ch-carousel__arrow[data-ch-pending]{visibility:hidden}</style></head><body>
<a href="#main">Skip</a><header>h</header><main id="main"><h1>C</h1>
<section class="ch-carousel" data-variant="hero" role="region" aria-roledescription="carousel" aria-label="Spring">
<div class="ch-carousel__track" tabindex="0">
<div class="ch-carousel__slide" role="group" aria-roledescription="slide" aria-label="1 of 2"><a href="/a">One</a></div>
<div class="ch-carousel__slide" role="group" aria-roledescription="slide" aria-label="2 of 2"><a href="/b">Two</a></div></div>
<div><button type="button" class="ch-carousel__arrow" data-ch-carousel="prev" data-ch-pending aria-label="Previous slide">‹</button>
<button type="button" class="ch-carousel__arrow" data-ch-carousel="next" data-ch-pending aria-label="Next slide">›</button></div>
</section></main><footer>f</footer>${module}</body></html>`;
    const without = await run("hero-bare.html", hero(""));
    expect(without("carousel-focus")?.examples).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/the carousel module did not run/),
        expect.stringMatching(/Tab can land in a slide out of view/),
      ]),
    );
    const withModule = await run(
      "hero-module.html",
      hero('<script defer src="carousel.js"></script>'),
    );
    expect(withModule("carousel-focus")).toMatchObject({ ok: true });
    expect(withModule("carousel-autoplay")).toMatchObject({ ok: true });
    // RFC-0027 27d: a playing hero needs its rotation control first, and one per page.
    const playing = hero('<script defer src="carousel.js"></script>')
      .replace('data-variant="hero"', 'data-variant="hero" data-autoplay="slow"')
      .replace(
        "</main>",
        '<section aria-roledescription="carousel" aria-label="More" data-autoplay="slow"></section></main>',
      );
    const p = await run("hero-playing.html", playing);
    expect(p("carousel-autoplay")?.examples).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/without a rotation control first/),
        expect.stringMatching(/one per page at most/),
      ]),
    );
    // Build chat's fallback and the eval look at the static preview: a proper shell, and no
    // complaint that a carousel's module did not run (previews run no scripts by design).
    const preview = renderPagePreview(
      {
        schemaVersion: 1,
        id: "site_PREVIEW0001",
        name: "Preview",
        slug: "preview",
        defaultLocale: "en",
        locales: ["en"],
      } as never,
      {
        path: "/p",
        title: "P",
        sections: [
          {
            id: "sec_previewcar1",
            kind: "surface",
            catalog: "blog@1",
            components: [
              { id: "root", component: "Stack", children: ["h", "car", "rail"] },
              { id: "h", component: "Heading", props: { text: "Offers", level: 1 } },
              {
                id: "car",
                component: "Carousel",
                props: { label: "Offers", variant: "hero", aspect: "16:9" },
                children: ["a", "b"],
              },
              {
                id: "rail",
                component: "Carousel",
                props: { label: "Cafés", peek: "s" },
                children: ["c1", "c2", "c3", "c4"],
              },
              { id: "c1", component: "Text", props: { text: "Mavi" } },
              { id: "c2", component: "Text", props: { text: "Kahve" } },
              { id: "c3", component: "Text", props: { text: "Liman" } },
              { id: "c4", component: "Text", props: { text: "Köşe" } },
              { id: "a", component: "Text", props: { text: "Spring" } },
              { id: "b", component: "Link", props: { label: "Order", href: "/order" } },
            ],
          },
        ],
      } as never,
    );
    const pv = await run("preview.html", preview.html, [1440, 390]);
    for (const id of ["skip-link", "landmarks", "carousel-focus", "tap-target", "overflow-x"])
      expect(pv(id), id).toMatchObject({ ok: true });
    // RFC-0028: a wide picture in a square cover frame is cut to a quarter; a focal point excuses it.
    await writeFile(
      path.join(dir, "wide.svg"),
      `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#369"/></svg>`,
    );
    const crops = await run(
      "crops.html",
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><style>img{width:200px;height:200px;object-fit:cover}</style></head><body><main><h1>C</h1>
<section data-section-id="sec_crop"><img src="wide.svg" alt="Blind"><img src="wide.svg" alt="Steered" style="object-position:20% 50%"></section></main></body></html>`,
    );
    expect(crops("image-fit")?.examples).toEqual([
      expect.stringMatching(/keeps 25% of the picture with no focal point/),
    ]);
    // RFC-0023 §2: a web font straight onto a system font moves the text when it loads; one
    // followed by its metric-matched fallback does not. (A data URL: file:// pages load no font files.)
    const woff2 = await readFile(
      path.join(
        import.meta.dirname,
        "../../../starters/blog/public/fonts/v1/inter-latin-wght-normal.woff2",
      ),
      "base64",
    );
    const src = `url(data:font/woff2;base64,${woff2}) format("woff2")`;
    const fonts = await run(
      "fonts.html",
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><style>
@font-face{font-family:Bare;src:${src}}@font-face{font-family:Tuned;src:${src}}
@font-face{font-family:"Tuned Fallback";src:local("Arial");size-adjust:107%;ascent-override:90%}
</style></head><body><main><h1 style="font-family:Tuned,'Tuned Fallback',sans-serif">Matched</h1>
<p style="font-family:Bare,sans-serif">Jumps</p></main></body></html>`,
    );
    expect(fonts("font-fallback")?.examples).toEqual([
      expect.stringMatching(/p "Jumps" — "bare" has no metric-matched fallback/),
    ]);
  }, 90_000);

  it("names a body surface that cannot be shown and a script the CSP blocked", async () => {
    dir ??= await mkdtemp(path.join(os.tmpdir(), "cloudhal-render-test-"));
    const render = async (name: string, html: string) => {
      const file = path.join(dir, name);
      await writeFile(file, html);
      const r = await renderPage(renderer, pathToFileURL(file).href, {
        widths: [1440],
        fullPage: false,
        timeoutMs: 50_000,
      });
      return (id: string) => r.checks.find((c) => c.id === id);
    };
    await writeFile(path.join(dir, "theme.js"), "document.body.dataset.ran = '1';");
    // The Site Worker's policy, as a meta tag (a file:// page has no headers); the markup is what
    // a preview draws for a broken ```surface fence and for an unknown component in one.
    const head = (csp: string) =>
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><meta http-equiv="${csp}" content="script-src 'self'"></head><body><main><h1>S</h1>`;
    const page = (csp: string) =>
      `${head(csp)}<section data-section-id="sec_body"><div class="ch-surface-problem" role="note"><p><strong>This interactive block cannot be shown.</strong> Fix it in Markdown mode:</p><ul><li><code>srf_cards/components/c1 unknown component</code></li></ul></div>
<div class="ch-block ch-block--missing" data-component-id="c2"><p>link-cards: unknown block type</p></div>
<div class="ch-block ch-block--missing" data-component-id="c3"><p>lens-hero: shown by the theme on the site</p></div></section>
<script>document.body.dataset.inline = "1";</script><script src="theme.js"></script></main></body></html>`;
    const blocked = await render("csp.html", page("content-security-policy"));
    expect(blocked("surface-broken")?.examples).toEqual([
      expect.stringMatching(
        /section sec_body div\.ch-surface-problem .* — srf_cards\/components\/c1 unknown component$/,
      ),
      expect.stringMatching(/component c2 .* — link-cards: unknown block type$/),
    ]);
    expect(blocked("script-blocked")?.examples).toEqual([
      expect.stringMatching(
        /^script .* — an inline script .*was blocked by script-src-elem; ship it as a file/,
      ),
    ]);
    // `cloudhal dev` sends the policy report-only, a header only (a meta tag cannot): the same
    // script, named as what a deploy blocks.
    const server = createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.setHeader("content-security-policy-report-only", "script-src 'self'");
      res.end(page("x-none").replace('<script src="theme.js"></script>', ""));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as AddressInfo;
      const r = await renderPage(renderer, `http://127.0.0.1:${port}/`, {
        widths: [1440],
        fullPage: false,
        timeoutMs: 50_000,
      });
      expect(r.checks.find((c) => c.id === "script-blocked")?.examples).toEqual([
        expect.stringMatching(/an inline script .*would be blocked on the site by script-src-elem/),
      ]);
    } finally {
      server.close();
    }
  }, 90_000);

  it("names a theme Tabs without its slots, and a tablist the tabs module never bound", async () => {
    dir ??= await mkdtemp(path.join(os.tmpdir(), "cloudhal-render-test-"));
    // RFC-0052 §5: a preview's marker before a theme's own Tabs; §6: the module drops pending.
    // (A classic script here: Chrome loads no module from file://.)
    await writeFile(path.join(dir, "tabs.js"), TABS_MODULE);
    const marker = `<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="ch-sec_t-root" data-component="Tabs"></template>`;
    const tabs = (tab: string) =>
      `<div class="my-tabs" data-slot="tabs" data-orientation="horizontal"><div data-slot="tabs-list" role="tablist" aria-label="Plans" data-ch-pending><button type="button" ${tab} id="p1-tab" aria-controls="p1" aria-selected="true" tabindex="0" data-selected>Monthly</button></div><div data-slot="tabs-panel" role="tabpanel" id="p1" aria-labelledby="p1-tab" tabindex="0" data-selected><p>Billed monthly.</p></div></div>`;
    const page = (body: string, script: string) =>
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"></head><body><main><h1>T</h1><section data-section-id="sec_t">${body}</section></main>${script}</body></html>`;
    const run = async (name: string, html: string) => {
      await writeFile(path.join(dir, name), html);
      const r = await renderPage(renderer, pathToFileURL(path.join(dir, name)).href, {
        widths: [1440],
        fullPage: false,
        timeoutMs: 50_000,
      });
      return (id: string) => r.checks.find((c) => c.id === id);
    };
    const bad = await run("tabs-bad.html", page(marker + tabs('role="tab"'), ""));
    expect(bad("override-slots")?.examples).toEqual([
      expect.stringMatching(
        /^section sec_t div\.my-tabs .* — the theme's Tabs lacks tabs-tab; its runtime module won't bind/,
      ),
    ]);
    expect(bad("tabs-module")?.examples).toEqual([
      expect.stringMatching(/the tabs module did not run, so they select nothing$/),
    ]);
    const good = await run(
      "tabs-good.html",
      page(
        marker + tabs('role="tab" data-slot="tabs-tab"'),
        '<script defer src="tabs.js"></script>',
      ),
    );
    expect(good("override-slots")).toMatchObject({ ok: true });
    expect(good("tabs-module")).toMatchObject({ ok: true });
  }, 90_000);

  it("reads the page as a browser agent does (RFC-0056 §2, the agent group)", async () => {
    dir ??= await mkdtemp(path.join(os.tmpdir(), "cloudhal-render-test-"));
    const file = path.join(dir, "agent.html");
    await writeFile(
      file,
      `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"></head><body><main><h1>Agents</h1><section data-section-id="sec_agent">
<button type="button" class="icon"><svg width="24" height="24"></svg></button>
<p><label>Email <input name="email" autocomplete="e-mail"></label></p>
<div style="position:relative;width:200px"><button type="button">Buy</button><div class="cover" style="position:absolute;inset:0;background:#fff">Sale</div></div>
<form toolname="Bad-Name"><label>Query <input name="q"></label> <button>Go</button></form>
<p><a href="#ok">Fine</a></p></section></main></body></html>`,
    );
    const r = await renderPage(renderer, pathToFileURL(file).href, {
      widths: [1440],
      fullPage: false,
      timeoutMs: 50_000,
    });
    const check = (id: string) => r.checks.find((c) => c.id === id);
    expect(check("agent-name")).toMatchObject({ ok: false, count: 1, group: "agent" });
    expect(check("agent-name")?.examples[0]).toMatch(/button\.icon — no accessible name/);
    expect(check("agent-autocomplete")?.examples).toEqual([
      expect.stringMatching(/"e-mail" is not an autocomplete field name$/),
    ]);
    expect(check("agent-occluded")?.examples).toEqual([
      expect.stringMatching(/button "Buy" — covered at its centre by section sec_agent div\.cover/),
    ]);
    expect(check("agent-tool-form")?.examples).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/toolname "Bad-Name" is not a-z/),
        expect.stringMatching(/no tooldescription$/),
        expect.stringMatching(/no toolparamdescription on q$/),
      ]),
    );
    expect(check("agent-cls")).toMatchObject({ ok: true, group: "agent" });
    expect(check("contrast")?.group).toBeUndefined();
  }, 90_000);
});

describe("localRender", () => {
  it("is off with CLOUDHAL_RENDER=off or without a Chrome", () => {
    expect(localRender({ CLOUDHAL_RENDER: "off" })).toBeUndefined();
    expect(localRender({ CHROME_PATH: "/nonexistent/chrome" })).toBeUndefined();
  });
});

const STARTS_SECOND_TIME = `n=$(wc -l < "$(dirname "$0")/launches" | tr -d ' ')
[ "$n" -lt 2 ] && exit 1
echo "DevTools listening on ws://127.0.0.1:9/devtools/browser/x" >&2
exec sleep 30`;

describe("chromeRenderer", () => {
  const unix = process.platform !== "win32";
  // A fake Chrome: a shell script that logs each launch's arguments, then does `body`.
  const fakeChrome = async (body: string) => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-render-retry-"));
    const log = path.join(tmp, "launches");
    const fake = path.join(tmp, "chrome");
    await writeFile(fake, `#!/bin/sh\necho "$$ $@" >> "${log}"\n${body}\n`, { mode: 0o755 });
    const launches = async () => (await readFile(log, "utf8")).trim().split("\n");
    return { tmp, fake, log, launches };
  };
  const profile = (line?: string) => /--user-data-dir=(\S+)/.exec(line ?? "")?.[1];
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it.skipIf(!unix)(
    "launches a Chrome that keeps exiting three times, each with a new profile",
    async () => {
      const f = await fakeChrome("exit 1");
      try {
        await expect(chromeRenderer(f.fake, { backoffMs: 10 }).session()).rejects.toThrow(
          "Chrome exited (3 launches)",
        );
        const launches = await f.launches();
        expect(launches).toHaveLength(3);
        expect(new Set(launches.map(profile)).size).toBe(3);
      } finally {
        await rm(f.tmp, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!unix)(
    "kills a launch that hangs past startMs and says how long it waited",
    async () => {
      const f = await fakeChrome("exec sleep 30");
      try {
        // 1 s: a fake's shell can take a few hundred ms to start while vitest is busy, and it must
        // have logged its pid before the renderer gives up on it.
        const renderer = chromeRenderer(f.fake, { startMs: 1000, launches: 2, backoffMs: 10 });
        await expect(renderer.session()).rejects.toThrow(
          "Chrome did not start within 1 s (2 launches)",
        );
        const pids = (await f.launches()).map((line) => Number(line.split(" ")[0]));
        expect(pids).toHaveLength(2);
        for (let i = 0; i < 50 && pids.some(alive); i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(pids.filter(alive)).toEqual([]);
      } finally {
        await rm(f.tmp, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(!unix)("recovers when a later launch starts", async () => {
    // The second launch prints an endpoint (on a closed port), so the renderer gets past the
    // launch and fails only at connecting: the retry reached a started Chrome.
    const f = await fakeChrome(STARTS_SECOND_TIME);
    const renderer = chromeRenderer(f.fake, { backoffMs: 10 });
    try {
      await expect(renderer.session()).rejects.toThrow("could not reach Chrome");
      expect(await f.launches()).toHaveLength(2);
    } finally {
      renderer.stop();
      await rm(f.tmp, { recursive: true, force: true });
    }
  });
});
