// @vitest-environment happy-dom
/**
 * RFC-0052 §8, P2c: server/runtime parity. The served module drives the server's HTML to a state
 * (Carousel: slide 2; Dialog and Drawer: open, then closed), and the ARIA snapshot of the driven
 * DOM (roles, `aria-*`, `tabindex`, `hidden`, slots, presence and native states) is compared with
 * the server's. The server only draws the initial state, so the test asserts the invariants (the
 * same slots, no role or name lost) and pins the exact difference: what the module adds.
 * Focus, the top layer and `interestfor` are the Chrome tier's (happy-dom has none of them).
 */
import type { Element } from "happy-dom";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { CLIENT_MODULES } from "../../src/client-modules/registry.ts";
import { accessibleName, all, ariaSnapshot, isInteractive, parse } from "./dom.ts";
import { galleryCases, renderCase } from "./gallery.ts";

/** The happy-dom globals these tests use (the package's types have no DOM lib). */
const dom = globalThis as unknown as {
  document: { body: Element & { innerHTML: string } };
  HTMLElement: { prototype: Record<string, unknown> };
};
const body = () => dom.document.body;

/** The served module by name, run the way a browser runs it (a constant string we ship). */
const runModule = (name: string) => {
  const code = CLIENT_MODULES.find((m) => m.name === name)?.code;
  if (!code) throw new Error(`no module ${name}`);
  new Function(code)();
};

/** The example case of a primitive, in English and markup 1. */
function serverHtml(name: string): string {
  const c = galleryCases().find(
    (c) => c.spec.name === name && c.variant.name === "example" && c.locale === "en",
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
    // What only the module draws: the arrows shown and disabled at the end, the current marker,
    // and the live region that names the slide.
    expect(minus(after, before)).toEqual([
      'a aria-current=true aria-label=Slide 2 name="Slide 2"',
      'button[carousel-arrow] aria-controls=ch-sec_gal_carousel-root-track aria-disabled=false aria-label=Previous slide name="Previous slide"',
      'button[carousel-arrow] aria-controls=ch-sec_gal_carousel-root-track aria-disabled=true aria-label=Next slide name="Next slide"',
      "p aria-live=polite",
    ]);
    expect(minus(before, after)).toEqual([
      'a aria-label=Slide 2 name="Slide 2"',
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
