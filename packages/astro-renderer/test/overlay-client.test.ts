// @vitest-environment happy-dom
/**
 * RFC-0025 §3, #413 P0: the overlay module's fallbacks, run in a DOM. Tooltips follow WCAG 1.4.13
 * (hoverable, persistent, dismissible) where `interestfor` is missing, and a lightbox's arrow keys
 * follow the reading direction.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OVERLAY_SCRIPT } from "../src/overlay-client.ts";

/** The bits of the happy-dom globals these tests use (the package's types have no DOM lib). */
interface El {
  id: string;
  hidden: boolean;
  matches(selector: string): boolean;
  focus(): void;
  blur(): void;
  dispatchEvent(event: unknown): boolean;
  showPopover?: () => void;
  hidePopover?: () => void;
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string; dir: string };
    getElementById(id: string): El | null;
    querySelectorAll(s: string): El[];
    dispatchEvent(event: unknown): boolean;
  };
  Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
  KeyboardEvent: new (type: string, init?: { key?: string; bubbles?: boolean }) => unknown;
};
const document = dom.document;

function run(html: string) {
  document.body.innerHTML = html;
}
// The module is a constant string we ship; running it here is what the browser does with it.
const start = () => new Function(OVERLAY_SCRIPT.code)();

/** A tooltip whose popover state and hover are driven by the test. */
function tooltip() {
  run(
    '<a id="t" href="/plans" interestfor="tip">Pricing</a><div popover="hint" id="tip" role="tooltip">From $9</div>',
  );
  const trigger = document.getElementById("t") as El;
  const tip = document.getElementById("tip") as El;
  const hover = new Set<El>();
  let open = false;
  tip.showPopover = () => {
    open = true;
  };
  tip.hidePopover = () => {
    open = false;
  };
  for (const el of [trigger, tip]) {
    const matches = el.matches.bind(el);
    el.matches = (s: string) =>
      s === ":hover" ? hover.has(el) : s === ":popover-open" ? el === tip && open : matches(s);
  }
  start();
  const fire = (el: El, type: string) => el.dispatchEvent(new dom.Event(type));
  return { trigger, tip, hover, isOpen: () => open, fire };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.body.dir = "";
});

describe("tooltip fallback (WCAG 1.4.13)", () => {
  it("stays open while the pointer moves from the trigger onto the tooltip", () => {
    const t = tooltip();
    t.hover.add(t.trigger);
    t.fire(t.trigger, "mouseenter");
    expect(t.isOpen()).toBe(true);
    t.hover.delete(t.trigger);
    t.fire(t.trigger, "mouseleave");
    t.hover.add(t.tip);
    vi.advanceTimersByTime(1000);
    expect(t.isOpen()).toBe(true);
    t.hover.delete(t.tip);
    t.fire(t.tip, "mouseleave");
    vi.advanceTimersByTime(1000);
    expect(t.isOpen()).toBe(false);
  });

  it("hides on Escape pressed anywhere, not only on the trigger", () => {
    const t = tooltip();
    t.hover.add(t.trigger);
    t.fire(t.trigger, "mouseenter");
    expect(t.isOpen()).toBe(true);
    document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(t.isOpen()).toBe(false);
  });
});

describe("lightbox arrow keys", () => {
  const box = () =>
    '<dialog id="lb" class="ch-dialog ch-lightbox__dialog"><span class="ch-lightbox__count"></span>' +
    [0, 1, 2]
      .map(
        (i) => `<figure class="ch-lightbox__item" data-index="${i}"${i ? " hidden" : ""}></figure>`,
      )
      .join("") +
    "</dialog>";
  const shown = () =>
    [...document.querySelectorAll(".ch-lightbox__item")].findIndex((f) => !f.hidden);
  const key = (k: string) =>
    (document.getElementById("lb") as El).dispatchEvent(
      new dom.KeyboardEvent("keydown", { key: k, bubbles: true }),
    );

  it("moves forward with ArrowRight on a left-to-right page", () => {
    run(box());
    start();
    key("ArrowRight");
    expect(shown()).toBe(1);
  });

  it("moves forward with ArrowLeft on a right-to-left page", () => {
    run(box());
    document.body.dir = "rtl";
    start();
    key("ArrowLeft");
    expect(shown()).toBe(1);
    key("ArrowRight");
    expect(shown()).toBe(0);
  });
});
