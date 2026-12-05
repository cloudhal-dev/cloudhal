// @vitest-environment happy-dom
/**
 * Catalog 1.1 (#413 P2d): the `slider` module (`runtime-src/slider.ts`, served as
 * `/_cloudhal/slider.1.js`), run in a DOM over the server's Slider: a static Slider's shown value
 * follows the input, a bound one's is left to the runtime, and `aria-valuetext` says what the
 * output shows.
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import { renderSurface } from "../src/surfaces.ts";

/** The bits of the happy-dom globals these tests use (the package's types have no DOM lib). */
interface El {
  value: string;
  textContent: string | null;
  getAttribute(name: string): string | null;
  dispatchEvent(event: unknown): boolean;
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string };
    querySelector(s: string): El | null;
    querySelectorAll(s: string): Iterable<{ remove(): void }>;
  };
  Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
};

/** The server's Slider in the document (without its scripts), then the module run over it. */
function mount(props: Record<string, unknown>, data?: Record<string, unknown>): void {
  const section = {
    id: "sec_slider1",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Slider", props: { label: "Seats", min: 1, max: 50, ...props } },
    ],
    ...(data ? { data } : {}),
  } as unknown as SurfaceSection;
  const html = renderSurface(section);
  dom.document.body.innerHTML = html;
  for (const script of dom.document.querySelectorAll("script")) script.remove();
  new Function(clientModule("slider").code)();
}

const input = () => dom.document.querySelector('input[type="range"]') as El;
const output = () => dom.document.querySelector('[data-slot="slider-value"]') as El;
const move = (to: number) => {
  input().value = String(to);
  input().dispatchEvent(new dom.Event("input", { bubbles: true }));
};
/** Mutation observers report in a microtask. */
const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  dom.document.body.innerHTML = "";
});

describe("the slider module (catalog 1.1)", () => {
  it("moves a static Slider's shown value with the input", () => {
    mount({ value: 5 });
    expect(output().textContent).toBe("5");
    move(12);
    expect(output().textContent).toBe("12");
  });

  it("leaves a bound output to the runtime", () => {
    mount({ value: { path: "/seats" } }, { seats: 5 });
    move(12);
    expect(output().textContent).toBe("5");
  });

  it("keeps aria-valuetext equal to what the output shows", async () => {
    mount({ value: 5, valueText: "Five seats" });
    expect(input().getAttribute("aria-valuetext")).toBe("Five seats");
    move(7);
    await settle();
    expect(output().textContent).toBe("7");
    expect(input().getAttribute("aria-valuetext")).toBe("7");
    // As when the runtime writes a bound valueText.
    output().textContent = "8 seats";
    await settle();
    expect(input().getAttribute("aria-valuetext")).toBe("8 seats");
  });
});
