// @vitest-environment happy-dom
/**
 * RFC-0052 §8, P2c: server/runtime parity. The served module drives the server's HTML to a state
 * (Carousel: slide 2; Dialog and Drawer: open, then closed; Tabs in markup 2: the second tab, then
 * back to the first), and the ARIA snapshot of the driven
 * DOM (roles, `aria-*`, `tabindex`, `hidden`, slots, presence and native states) is compared with
 * the server's. The server only draws the initial state, so the test asserts the invariants (the
 * same slots, no role or name lost) and pins the exact difference: what the module adds.
 * A live Table (RFC-0055 §10): a Toggle read through `choose` redraws its rows, which must equal
 * the server's rows for the new data. Focus, the top layer and `interestfor` are the Chrome
 * tier's (happy-dom has none of them).
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import type { MarkupVersion } from "@cloudhal/core-ts/surfaces";
import type { Element } from "happy-dom";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { CLIENT_MODULES } from "../../src/client-modules/registry.ts";
import { renderSurface } from "../../src/surfaces.ts";
import { accessibleName, all, ariaSnapshot, isInteractive, parse } from "./dom.ts";
import { galleryCases, renderCase } from "./gallery.ts";
import { GALLERY_MEDIA, LIVE_TABLE } from "./primitive-gallery.ts";

/** The happy-dom globals these tests use (the package's types have no DOM lib). */
const dom = globalThis as unknown as {
  document: { body: Element & { innerHTML: string }; activeElement: unknown };
  HTMLElement: { prototype: Record<string, unknown> };
  KeyboardEvent: new (type: string, init: { key: string; bubbles: boolean }) => Event;
};
const body = () => dom.document.body;

/** The served module by name, run the way a browser runs it (a constant string we ship). */
const runModule = (name: string) => {
  const code = CLIENT_MODULES.find((m) => m.name === name)?.code;
  if (!code) throw new Error(`no module ${name}`);
  new Function(code)();
};

/** The example case of a primitive, in English and markup 1 (or `markup`). */
function serverHtml(name: string, markup: MarkupVersion = 1): string {
  const c = galleryCases().find(
    (c) =>
      c.spec.name === name &&
      c.variant.name === "example" &&
      c.locale === "en" &&
      c.markup === markup,
  );
  if (!c) throw new Error(`no case ${name}`);
  return renderCase(c);
}

/** The server's HTML in the document, without its module scripts (the test runs them). */
function mount(html: string): void {
  const open = '<script type="module"';
  let out = "";
  let from = 0;
  for (let at = html.indexOf(open); at >= 0; at = html.indexOf(open, from)) {
    out += html.slice(from, at);
    from = html.indexOf("</script>", at) + "</script>".length;
  }
  body().innerHTML = out + html.slice(from);
}

/** Lines only in `a`, as a sorted multiset difference. */
function minus(a: readonly string[], b: readonly string[]): string[] {
  const left = [...b];
  return a
    .filter((line) => {
      const at = left.indexOf(line);
      if (at < 0) return true;
      left.splice(at, 1);
      return false;
    })
    .sort();
}

/** The invariants a driven state keeps: the same slots, every role and every control's name. */
function expectInvariants(server: Element, driven: Element): void {
  const slots = (root: Element) => all(root).flatMap((el) => el.getAttribute("data-slot") ?? []);
  const roles = (root: Element) =>
    all(root).flatMap((el) =>
      el.hasAttribute("role") ? `${el.tagName}:${el.getAttribute("role")}` : [],
    );
  const names = (root: Element) =>
    all(root)
      .filter(isInteractive)
      .map((el) => `${el.tagName}:${accessibleName(el, root) !== ""}`);
  expect(slots(driven)).toEqual(slots(server));
  expect(roles(driven)).toEqual(roles(server));
  expect(names(driven)).toEqual(names(server));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  body().innerHTML = "";
});

describe("server/runtime parity: Carousel (RFC-0052 §8)", () => {
  it("goes to slide 2 through the module, keeping the server's slots, roles and names", () => {
    vi.useFakeTimers();
    const html = serverHtml("Carousel");
    mount(html);
    // happy-dom lays nothing out: each slide is as wide as the track, and the one scrolled to is in it.
    let at = 0;
    const slides = () => all(body()).filter((el) => el.classList.contains("ch-carousel__slide"));
    const proto = dom.HTMLElement.prototype;
    const saved = { rect: proto.getBoundingClientRect, into: proto.scrollIntoView };
    proto.getBoundingClientRect = function (this: Element) {
      const i = slides().indexOf(this);
      const left = i < 0 ? 0 : (i - at) * 100;
      return { left, right: left + 100, width: 100, top: 0, bottom: 100, height: 100 };
    };
    proto.scrollIntoView = function (this: Element) {
      at = Math.max(0, slides().indexOf(this));
    };
    onTestFinished(() => {
      proto.getBoundingClientRect = saved.rect;
      proto.scrollIntoView = saved.into;
    });
    runModule("carousel");
    const marks = all(body()).filter(
      (el) => el.closest(".ch-carousel__markers") && el.tagName === "A",
    );
    (marks[1] as unknown as { click(): void }).click();
    vi.advanceTimersByTime(400);

    const server = parse(html);
    expectInvariants(server, body());
    const before = ariaSnapshot(server);
    const after = ariaSnapshot(body());
    // What only the module draws: the arrows shown and disabled at the end, the current marker
    // (`aria-current` and, catalog 1.1, `data-current`), and the live region that names the slide.
    expect(minus(after, before)).toEqual([
      'a[carousel-marker] aria-current=true aria-label=Slide 2 data-current name="Slide 2"',
      'button[carousel-arrow] aria-controls=ch-sec_gal_carousel-root-track aria-disabled=false aria-label=Previous slide name="Previous slide"',
      'button[carousel-arrow] aria-controls=ch-sec_gal_carousel-root-track aria-disabled=true aria-label=Next slide name="Next slide"',
      "p aria-live=polite",
    ]);
    expect(minus(before, after)).toEqual([
      'a[carousel-marker] aria-label=Slide 2 name="Slide 2"',
      'button[carousel-arrow] aria-controls=ch-sec_gal_carousel-root-track aria-label=Next slide data-ch-pending name="Next slide"',
      'button[carousel-arrow] aria-controls=ch-sec_gal_carousel-root-track aria-label=Previous slide data-ch-pending name="Previous slide"',
    ]);
    expect(all(body()).find((el) => el.getAttribute("aria-live"))?.textContent).toBe("2 of 2");
  });
});

describe("server/runtime parity: Dialog and Drawer (RFC-0052 §8)", () => {
  for (const name of ["Dialog", "Drawer"]) {
    it(`${name}: opens through the module's command handling, then closes back to the server's state`, async () => {
      const html = serverHtml(name);
      mount(html);
      runModule("overlay");
      const id = `ch-sec_gal_${name.toLowerCase()}-it`;
      const opener = all(body()).find((el) => el.getAttribute("command") === "show-modal");
      const close = all(body()).find((el) => el.getAttribute("command") === "close");
      const settle = () => new Promise((r) => setTimeout(r, 0));
      (opener as unknown as { click(): void }).click();
      await settle();

      const server = parse(html);
      expectInvariants(server, body());
      const before = ariaSnapshot(server);
      const open = ariaSnapshot(body());
      const slot = name.toLowerCase();
      // Open is the browser's own state (`<dialog open>`, never mirrored as `data-open`); the
      // module keeps the trigger's `aria-expanded` in step.
      expect(minus(open, before)).toEqual([
        `button[button] aria-controls=${id} aria-expanded=true aria-haspopup=dialog name="Open"`,
        `dialog[${slot}] aria-labelledby=${id}-title open`,
      ]);
      expect(minus(before, open)).toEqual([
        `button[button] aria-controls=${id} aria-haspopup=dialog name="Open"`,
        `dialog[${slot}] aria-labelledby=${id}-title`,
      ]);

      (close as unknown as { click(): void }).click();
      await settle();
      expectInvariants(server, body());
      expect(minus(ariaSnapshot(body()), before)).toEqual([
        `button[button] aria-controls=${id} aria-expanded=false aria-haspopup=dialog name="Open"`,
      ]);
    });
  }
});

describe("server/runtime parity: Tabs in markup 2 (RFC-0052 §6, §8)", () => {
  it("selects the second tab with the module's keys, and back again to the server's own state", () => {
    const html = serverHtml("Tabs", 2);
    mount(html);
    runModule("tabs");
    const tabs = all(body()).filter((el) => el.getAttribute("data-slot") === "tabs-tab");
    const press = (at: Element, key: string) => {
      (at as unknown as { focus(): void }).focus();
      at.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true }) as never);
    };
    press(tabs[0] as Element, "ArrowRight");
    expect(dom.document.activeElement).toBe(tabs[1]);

    const server = parse(html);
    expectInvariants(server, body());
    const before = ariaSnapshot(server);
    const second = ariaSnapshot(body());
    const id = "ch-sec_gal_tabs-root-k0i";
    // The selection moves: the tabs' aria-selected, roving tabindex and data-selected, the
    // panels' data-selected and hidden="until-found"; the list is bound (no data-ch-pending).
    expect(minus(second, before)).toEqual([
      `button[tabs-tab] aria-controls=${id}1 aria-selected=false role=tab tabindex=-1 name="Monthly"`,
      `button[tabs-tab] aria-controls=${id}2 aria-selected=true data-selected role=tab tabindex=0 name="Monthly"`,
      `div[tabs-list] role=tablist`,
      `div[tabs-panel] aria-labelledby=${id}1-tab hidden=until-found role=tabpanel`,
      `div[tabs-panel] aria-labelledby=${id}2-tab data-selected role=tabpanel tabindex=0 name="Monthly"`,
    ]);
    expect(minus(before, second)).toEqual([
      `button[tabs-tab] aria-controls=${id}1 aria-selected=true data-selected role=tab tabindex=0 name="Monthly"`,
      `button[tabs-tab] aria-controls=${id}2 aria-selected=false role=tab tabindex=-1 name="Monthly"`,
      "div[tabs-list] data-ch-pending role=tablist",
      `div[tabs-panel] aria-labelledby=${id}1-tab data-selected role=tabpanel tabindex=0 name="Monthly"`,
      `div[tabs-panel] aria-labelledby=${id}2-tab hidden=until-found role=tabpanel`,
    ]);

    // Back to the first tab: exactly the server's state, bound.
    press(tabs[1] as Element, "ArrowLeft");
    expect(dom.document.activeElement).toBe(tabs[0]);
    expect(minus(ariaSnapshot(body()), before)).toEqual(["div[tabs-list] role=tablist"]);
    expect(minus(before, ariaSnapshot(body()))).toEqual([
      "div[tabs-list] data-ch-pending role=tablist",
    ]);
  });
});

describe("server/runtime parity: a live Table (RFC-0055 §10)", () => {
  it("redraws the rows through surface.12 and the table module as the server draws them", async () => {
    const draw = (billing: string) =>
      renderSurface({ ...LIVE_TABLE, data: { ...LIVE_TABLE.data, billing } } as SurfaceSection, {
        media: GALLERY_MEDIA,
      });
    const html = draw("monthly");
    mount(html);
    // The runtime is a constant string run as a function body, which can't `import()` here: its
    // import of the table module goes through a hook that imports the served code.
    const table = CLIENT_MODULES.find((m) => m.name === "table");
    const surface = CLIENT_MODULES.find((m) => m.name === "surface");
    if (!table || !surface) throw new Error("no table or surface module");
    const hook = globalThis as unknown as { chTable: () => Promise<unknown> };
    hook.chTable = () =>
      import(
        /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(`${table.code}\n//parity`).toString("base64")}`
      );
    new Function(surface.code.replace(`import("${table.path}")`, "globalThis.chTable()"))();
    const sorts = () => all(body()).filter((el) => el.getAttribute("data-slot") === "table-sort");
    await vi.waitFor(() => expect(sorts()).toHaveLength(2));

    const yearly = all(body()).find((el) => el.getAttribute("value") === "yearly") as unknown as {
      checked: boolean;
      dispatchEvent(e: Event): boolean;
    };
    yearly.checked = true;
    yearly.dispatchEvent(new Event("change", { bubbles: true }));
    const tbody = (root: Element) => root.querySelector("tbody")?.innerHTML;
    const server = parse(draw("yearly"));
    await vi.waitFor(() => expect(tbody(body())).toBe(tbody(server)));
    // the table's header, caption and status line stay; only the sort buttons are the module's
    // (the Toggle's checked state is a property here, not the server's attribute: left out)
    const tableOf = (root: Element) => root.querySelector('[data-slot="table"]') as Element;
    const before = ariaSnapshot(tableOf(server));
    const after = ariaSnapshot(tableOf(body()));
    expect(minus(after, before)).toEqual([
      'button[table-sort] name="Plan"',
      'button[table-sort] name="Price"',
    ]);
    expect(minus(before, after)).toEqual([]);
  });
});
