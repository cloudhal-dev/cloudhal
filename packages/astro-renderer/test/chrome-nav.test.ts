// @vitest-environment happy-dom
/**
 * RFC-0055 §11 (P5h-a): chrome.3.js on the nav menus' parts. A submenu popover closes when focus
 * leaves both it and its trigger; Escape closes the innermost open `details[data-slot=nav-menu]`
 * around focus and puts focus on its summary (before the phone menu closes); every nav menu
 * mirrors its open state as `data-open`; and the header's bar gets the current item's logical
 * inline start and size. The markup is the one `NavMenu.astro` and `NavLink.astro` draw.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHROME_SCRIPT } from "../src/chrome-client.ts";

interface El {
  id: string;
  open: boolean;
  textContent: string | null;
  style: { getPropertyValue(name: string): string };
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  focus(): void;
  dispatchEvent(e: unknown): boolean;
  matches(s: string): boolean;
  hidePopover?: () => void;
  getBoundingClientRect(): { left: number; right: number; width: number };
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string };
    activeElement: unknown;
    documentElement: { setAttribute(n: string, v: string): void; removeAttribute(n: string): void };
    querySelector(s: string): El | null;
  };
  Event: new (type: string, init?: Record<string, unknown>) => Event & Record<string, unknown>;
  KeyboardEvent: new (type: string, init: { key: string; bubbles: boolean }) => unknown;
  FocusEvent: new (type: string, init: Record<string, unknown>) => unknown;
  ResizeObserver: unknown;
};
const $ = (s: string) => dom.document.querySelector(s) as El;

const BAR = `<header class="ch-header" data-behavior="static"><div class="ch-header__inner">
<nav class="ch-header__nav" aria-label="Main">
<a href="/about" class="ch-header__link">About</a>
<div class="ch-nav-menu" data-popover="" data-slot="nav-menu">
<a href="/topics" class="ch-header__current" data-slot="nav-menu-link">Topics</a>
<button type="button" class="ch-nav-menu__btn ch-header__current" popovertarget="ch-sub-1" aria-label="Topics submenu" data-slot="nav-menu-trigger">v</button>
<div popover="auto" id="ch-sub-1" class="ch-nav-menu__pop" data-slot="nav-menu-content"><ul><li><a id="news" href="/news" data-slot="nav-menu-link">News</a></li></ul></div>
</div></nav>
<details class="ch-menu" open><summary class="ch-menu__open">Menu</summary><div class="ch-menu__panel">
<details class="ch-nav-menu" open data-slot="nav-menu" data-open=""><summary id="outer" data-slot="nav-menu-trigger"><span>Topics</span></summary><ul data-slot="nav-menu-content">
<li><details class="ch-nav-menu" open data-slot="nav-menu" data-open=""><summary id="inner" data-slot="nav-menu-trigger"><a id="deep-parent" href="/news" data-slot="nav-menu-link">News</a></summary><ul data-slot="nav-menu-content"><li><a id="deep" href="/news/a" data-slot="nav-menu-link">A</a></li></ul></details></li>
</ul></details></div></details>
</div></header><a id="away" href="/away">Away</a>`;

/** The document outlives a test: the listeners each run adds are taken off after it. */
type Listen = (type: string, fn: unknown, options?: unknown) => void;
const doc = dom.document as unknown as { addEventListener: Listen; removeEventListener: Listen };
const added: Array<[string, unknown, unknown]> = [];
function run(): void {
  const add = doc.addEventListener.bind(doc);
  doc.addEventListener = (type, fn, options) => {
    added.push([type, fn, options]);
    add(type, fn, options);
  };
  try {
    // The module is a constant string we ship; running it here is what the browser does with it.
    new Function(CHROME_SCRIPT.code)();
  } finally {
    doc.addEventListener = add;
  }
}
function mount(): void {
  dom.document.body.innerHTML = BAR;
  run();
}
const pressEscape = () =>
  (dom.document as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(
    new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );

afterEach(() => {
  for (const [type, fn, options] of added.splice(0)) doc.removeEventListener(type, fn, options);
  dom.document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("chrome.3.js: nav menus (RFC-0055 §11)", () => {
  it("closes a submenu popover when focus leaves it and its trigger, not before", () => {
    mount();
    const pop = $("#ch-sub-1");
    let open = true;
    const hide = vi.fn(() => {
      open = false;
    });
    pop.matches = (s: string) => (s === ":popover-open" ? open : false);
    pop.hidePopover = hide;
    const blur = (from: El, to: El | null) =>
      from.dispatchEvent(new dom.FocusEvent("focusout", { bubbles: true, relatedTarget: to }));
    // trigger → into the popover, and within it: stays open
    blur($('[data-slot="nav-menu-trigger"]'), $("#news"));
    blur($("#news"), $('[data-slot="nav-menu-trigger"]'));
    // a click on the popover's padding moves focus nowhere: stays open (light dismiss handles outside)
    blur($("#news"), null);
    expect(hide).not.toHaveBeenCalled();
    blur($("#news"), $("#away"));
    expect(hide).toHaveBeenCalledTimes(1);
    // already closed: nothing more
    blur($('[data-slot="nav-menu-trigger"]'), $("#away"));
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it("closes the innermost open nav menu on Escape, focus to its summary, phone menu kept", () => {
    mount();
    $("#deep").focus();
    pressEscape();
    expect($("#inner").getAttribute("id")).toBe("inner");
    const inner = $("#inner") as unknown as { parentElement: El };
    const outer = $("#outer") as unknown as { parentElement: El };
    expect(inner.parentElement.open).toBe(false);
    expect(outer.parentElement.open).toBe(true);
    expect(dom.document.activeElement).toBe($("#inner"));
    expect($("details.ch-menu").open).toBe(true);
    // focus on the closed menu's summary sits in the outer one: the next Escape closes that
    pressEscape();
    expect(outer.parentElement.open).toBe(false);
    expect(dom.document.activeElement).toBe($("#outer"));
    expect($("details.ch-menu").open).toBe(true);
    // focus outside any nav menu: Escape closes the phone menu, as before
    $("#away").focus();
    pressEscape();
    expect($("details.ch-menu").open).toBe(false);
  });

  it("mirrors a nav menu's open state as data-open", () => {
    mount();
    const outer = ($("#outer") as unknown as { parentElement: El }).parentElement;
    const toggle = (target: El, newState: string) => {
      const e = new dom.Event("toggle");
      Object.defineProperty(e, "newState", { value: newState });
      target.dispatchEvent(e);
    };
    toggle(outer, "closed");
    expect(outer.hasAttribute("data-open")).toBe(false);
    toggle(outer, "open");
    expect(outer.hasAttribute("data-open")).toBe(true);
    toggle($("#ch-sub-1"), "open");
    expect($('.ch-header__nav > [data-slot="nav-menu"]').hasAttribute("data-open")).toBe(true);
    toggle($("#ch-sub-1"), "closed");
    expect($('.ch-header__nav > [data-slot="nav-menu"]').hasAttribute("data-open")).toBe(false);
  });

  it("gives the bar its current item's logical inline start and size", () => {
    const watched: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly cb: () => void;
        constructor(cb: () => void) {
          this.cb = cb;
        }
        observe() {
          watched.push(this.cb);
        }
      },
    );
    dom.document.body.innerHTML = BAR;
    $(".ch-header__nav").getBoundingClientRect = () => ({ left: 100, right: 700, width: 600 });
    $('.ch-header__nav > [data-slot="nav-menu"]').getBoundingClientRect = () => ({
      left: 250,
      right: 330,
      width: 80,
    });
    run();
    // the header's own height observer, then the bar and its current item
    expect(watched).toHaveLength(3);
    for (const cb of watched) cb();
    const bar = $(".ch-header__nav");
    expect(bar.style.getPropertyValue("--ch-active-item-inline-start")).toBe("150px");
    expect(bar.style.getPropertyValue("--ch-active-item-inline-size")).toBe("80px");
    // right to left: measured from the bar's right edge
    (bar as unknown as { style: { direction: string } }).style.direction = "rtl";
    (bar as unknown as { setAttribute(n: string, v: string): void }).setAttribute("dir", "rtl");
    for (const cb of watched) cb();
    expect(bar.style.getPropertyValue("--ch-active-item-inline-start")).toBe("370px");
  });
});
