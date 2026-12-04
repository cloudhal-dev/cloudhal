/**
 * RFC-0033 §4 with RFC-0003 §7.1, through `loadView` and `KitLayout`'s model: the header of a
 * translated page. Without a `primary` menu the derived header lists the default locale's pages and
 * the page's link localizer leads About to its Spanish twin (`/es/acerca`, what the e2e build
 * checks). With one, a page item resolves in the request's locale only: an item naming the English
 * page is hidden on a Spanish page ("other-locale"), one naming the Spanish twin is shown.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Page, Site } from "@cloudhal/core-contracts";
import { seedStarterSite } from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kitModel } from "../src/kit-layout.ts";
import { resetSource } from "../src/runtime.ts";
import { loadView, type ThemeView, type ViewOptions } from "../src/view/index.ts";

let dir: string;
let local: LocalStore;
let site: Site;
let about: Page;
let acerca: Page;

const options = (): ViewOptions => ({
  config: { dataDir: dir, siteId: site.id },
  strings: () => ({ notFoundTitle: "Gone", yes: "Yes", no: "No" }),
  NAV_CATEGORIES: false,
});

async function view(url: string) {
  const u = new URL(url, "https://blog.example");
  const a = {
    params: { path: u.pathname === "/" ? undefined : u.pathname.slice(1) },
    url: u,
    request: new Request(u),
    response: { status: undefined as number | undefined, headers: new Headers() },
    locals: {} as { cloudhalLinks?: (p: string) => string },
  };
  const v = await loadView(a, options());
  if (v instanceof Response) throw new Error(`expected a view, got ${v.status}`);
  return { v: v as ThemeView, links: a.locals.cloudhalLinks ?? ((p: string) => p) };
}

/** The header's links as the built page prints them (the locale middleware's rewrite). */
async function headerLinks(url: string) {
  const { v, links } = await view(url);
  return kitModel(v.layout).headerNav.map((i) => ({
    label: i.label,
    href: i.href && !i.external ? links(i.href) : i.href,
  }));
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-view-locale-"));
  local = await openLocalStore(dir);
  site = await seedStarterSite(local.store, { name: "Locale", slug: "locale" });
  site = await local.store.updateSite({ ...site, locales: [site.defaultLocale, "es"] });
  const seeded = (await local.store.listPages(site.id)).find((p) => p.path === "/about");
  if (!seeded) throw new Error("no about page");
  about = await local.store.updatePage({
    ...seeded,
    translation: { group: seeded.id, method: "original" },
  });
  const group = await local.store.translationGroup(site, about.id);
  const hash = group.members.find((m) => m.id === about.id)?.hash as string;
  ({ page: acerca } = await local.store.createPage(site, {
    siteId: site.id,
    path: "/acerca",
    title: "Acerca de",
    locale: "es",
    status: "published",
    sections: [{ id: "sec_es0acerca01", kind: "hero", heading: "Quiénes somos" }],
    translation: {
      group: about.id,
      method: "machine",
      source: { id: about.id, locale: about.locale, rev: about.rev, hash },
      provenance: { engine: "workers-ai", at: "2026-10-18T10:00:00Z" },
    },
  }));
  resetSource();
});

afterAll(async () => {
  resetSource();
  await local.close();
  await rm(dir, { recursive: true, force: true });
});

describe("a translated page's header", () => {
  it("without a primary menu: the derived header, About leading to the Spanish version", async () => {
    const es = await headerLinks("/es/acerca");
    expect(es).toContainEqual({ label: about.title, href: "/es/acerca" });
    expect(await headerLinks("/about")).toContainEqual({ label: about.title, href: "/about" });
  });

  it("with one: a page item shows in its own locale only, a link in every locale", async () => {
    const primary = await local.store.createMenu({
      siteId: site.id,
      key: "primary",
      maxDepth: 2,
      items: [
        { id: "item_ABOUT00001", kind: "page", pageId: about.id, labels: { en: "Who we are" } },
        { id: "item_ACERCA0001", kind: "page", pageId: acerca.id },
        {
          id: "item_GH00000001",
          kind: "url",
          href: "https://github.com/cloudhal-dev",
          labels: { en: "GitHub" },
          newTab: true,
        },
      ],
    });
    try {
      expect(await headerLinks("/es/acerca")).toEqual([
        { label: "Acerca de", href: "/es/acerca" },
        { label: "GitHub", href: "https://github.com/cloudhal-dev" },
      ]);
      expect(await headerLinks("/about")).toEqual([
        { label: "Who we are", href: "/about" },
        { label: "GitHub", href: "https://github.com/cloudhal-dev" },
      ]);
    } finally {
      await local.store.deleteMenu(primary);
    }
  });
});
