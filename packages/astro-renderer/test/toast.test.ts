// @vitest-environment happy-dom
/**
 * RFC-0055 §11 (P5h-c): toast.1.js on the region `KitLayout` draws (`toastRegionHtml`). A toast
 * stays 6 s plus 60 ms per character (at most 12 s), pauses while the pointer or focus is in the
 * region, closes on its button or on Escape, and at most three show. The announcer holds the text
 * only. surface.13 imports the module where the region exists and keeps the old toast where not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import { SURFACE_SCRIPT } from "../src/surface-client.ts";
import { toastRegionHtml } from "../src/toast-region.ts";

interface El {
  hidden: boolean;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  focus(): void;
  click(): void;
  dispatchEvent(e: unknown): boolean;
  querySelector(s: string): El | null;
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string };
    activeElement: unknown;
    querySelector(s: string): El | null;
    querySelectorAll(s: string): Iterable<El>;
  };
  Event: new (type: string, init?: Record<string, unknown>) => unknown;
  KeyboardEvent: new (type: string, init: { key: string; bubbles: boolean }) => unknown;
};
const $ = (s: string) => dom.document.querySelector(s) as El;
const toasts = () => [...dom.document.querySelectorAll('[data-slot="toast"]')];
const texts = () => toasts().map((li) => li.querySelector("span")?.textContent);

const WORDS = {
  copied: "Copied",
  linkCopied: "Link copied",
  notifications: "Notifications",
  dismiss: "Dismiss",
};
const dataUrl = (code: string) =>
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
let loads = 0;

/** A fresh copy of the served module (its state is per page). */
async function load(): Promise<{ toast(text: string): void }> {
  return import(/* @vite-ignore */ dataUrl(`${clientModule("toast").code}\n//${++loads}`));
}

beforeEach(() => {
  vi.useFakeTimers();
  dom.document.body.innerHTML = `${toastRegionHtml(WORDS)}<a id="away" href="/x">x</a>`;
});
afterEach(() => {
  vi.useRealTimers();
  dom.document.body.innerHTML = "";
});

describe("the toast region's markup (RFC-0055 §11)", () => {
  it("is a named, hidden region apart from a text-only announcer", () => {
    const html = toastRegionHtml({ ...WORDS, dismiss: 'Close "it"' });
    expect(html).toContain(
      '<section class="ch-toast-region" data-slot="toast-region" aria-label="Notifications" hidden>',
    );
    expect(html).toContain(
      '<div class="ch-sr-only" data-ch-toasts role="status" aria-live="polite"',
    );
    expect(html).toContain('aria-label="Close &quot;it&quot;"');
    expect(html).toContain('<ol class="ch-toasts"></ol>');
  });
});

describe("toast.1.js (RFC-0055 §11)", () => {
  it("shows a toast with a close button, announces the text alone, and goes after 6 s + 60 ms/char", async () => {
    const m = await load();
    m.toast("Copied");
    expect($('[data-slot="toast-region"]').hidden).toBe(false);
    expect(texts()).toEqual(["Copied"]);
    expect($('[data-slot="toast-close"]').getAttribute("aria-label")).toBe("Dismiss");
    vi.advanceTimersByTime(99);
    expect($("[data-ch-toasts]").textContent).toBe("Copied");
    vi.advanceTimersByTime(6000 + 6 * 60 - 99 - 1);
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(toasts()).toHaveLength(0);
    expect($('[data-slot="toast-region"]').hidden).toBe(true);
  });

  it("keeps a long toast at most 12 s", async () => {
    const m = await load();
    m.toast("x".repeat(300));
    vi.advanceTimersByTime(11_999);
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(toasts()).toHaveLength(0);
  });

  it("pauses while the pointer is over the region and resumes with the time left", async () => {
    const m = await load();
    const region = $('[data-slot="toast-region"]');
    m.toast("Copied");
    vi.advanceTimersByTime(5000);
    region.dispatchEvent(new dom.Event("pointerenter"));
    expect(region.hasAttribute("data-paused")).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(toasts()).toHaveLength(1);
    region.dispatchEvent(new dom.Event("pointerleave"));
    expect(region.hasAttribute("data-paused")).toBe(false);
    vi.advanceTimersByTime(1359);
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(toasts()).toHaveLength(0);
  });

  it("pauses while focus is in the region, not when it moves within", async () => {
    const m = await load();
    const region = $('[data-slot="toast-region"]');
    m.toast("A");
    m.toast("B");
    const [a, b] = [...dom.document.querySelectorAll('[data-slot="toast-close"]')];
    a?.focus();
    expect(region.hasAttribute("data-paused")).toBe(true);
    b?.focus();
    expect(region.hasAttribute("data-paused")).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect(toasts()).toHaveLength(2);
    $("#away").focus();
    expect(region.hasAttribute("data-paused")).toBe(false);
    vi.advanceTimersByTime(6060);
    expect(toasts()).toHaveLength(0);
  });

  it("closes the focused toast on Escape, focus to the next one's button, and on its button", async () => {
    const m = await load();
    m.toast("A");
    m.toast("B");
    m.toast("C");
    const close = () => [...dom.document.querySelectorAll('[data-slot="toast-close"]')];
    close()[0]?.focus();
    (dom.document.activeElement as El).dispatchEvent(
      new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(texts()).toEqual(["B", "C"]);
    expect(dom.document.activeElement).toBe(close()[0]);
    close()[1]?.click();
    expect(texts()).toEqual(["B"]);
    // any other key leaves it
    (dom.document.activeElement as El).dispatchEvent(
      new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(texts()).toEqual(["B"]);
  });

  it("shows at most three: a fourth closes the oldest", async () => {
    const m = await load();
    for (const t of ["1", "2", "3", "4"]) m.toast(t);
    expect(texts()).toEqual(["2", "3", "4"]);
  });

  it("does nothing on a page without the region", async () => {
    dom.document.body.innerHTML = '<div class="ch-toasts" data-ch-toasts role="status"></div>';
    const m = await load();
    m.toast("Copied");
    expect(dom.document.body.innerHTML).toBe(
      '<div class="ch-toasts" data-ch-toasts="" role="status"></div>',
    );
  });
});

describe("surface.13 raises toasts (RFC-0055 §11)", () => {
  const SURFACE = `<div data-ch-surface><script type="application/json" data-ch-state>{}</script><button data-ch-action='{"action":"copy","value":"hi"}'>Copy</button></div>`;
  async function copy(): Promise<void> {
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.resolve() } });
    const hook = globalThis as unknown as { chToast: () => Promise<unknown> };
    hook.chToast = load;
    const toast = clientModule("toast");
    const code = SURFACE_SCRIPT.code.replace(`import("${toast.path}")`, "globalThis.chToast()");
    expect(code).not.toBe(SURFACE_SCRIPT.code);
    new Function(code)();
    $("[data-ch-action]").click();
    await vi.waitFor(() => expect(dom.document.querySelector(".ch-toast")).not.toBeNull(), {
      interval: 1,
    });
    vi.unstubAllGlobals();
  }

  it("imports the toast module where the page has the region", async () => {
    vi.useRealTimers();
    dom.document.body.innerHTML = toastRegionHtml(WORDS) + SURFACE;
    await copy();
    expect(texts()).toEqual(["Copied"]);
  });

  it("keeps the old toast in the announcer where it does not", async () => {
    vi.useRealTimers();
    dom.document.body.innerHTML = `<div class="ch-toasts" data-ch-toasts role="status" data-copied="Copied"></div>${SURFACE}`;
    await copy();
    expect($("[data-ch-toasts] p.ch-toast").textContent).toBe("Copied");
    expect(toasts()).toHaveLength(0);
  });
});
