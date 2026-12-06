// @vitest-environment happy-dom
/**
 * RFC-0055 P5e: Switch in local mode. A native checkbox with `role="switch"` inside its label,
 * named by the label part alone and described by its help; bound with `checked: {path}`, the
 * interaction runtime writes it like a Checkbox. Its thumb moves with logical insets (it mirrors
 * right to left) and on/off follows `:checked`, never a `data-*` copy.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { SURFACE_SCRIPT } from "../src/surface-client.ts";
import { renderSurface } from "../src/surfaces.ts";

interface El {
  textContent: string | null;
  checked: boolean;
  dispatchEvent(event: unknown): boolean;
}
const dom = globalThis as unknown as {
  document: { body: { innerHTML: string; querySelector(s: string): El | null } };
  Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
};

const surface = (components: SurfaceComponent[], data?: Record<string, unknown>) =>
  ({
    id: "sec_switch00001",
    kind: "surface",
    catalog: "blog@1",
    components,
    ...(data ? { data } : {}),
  }) as SurfaceSection;

const ID = "ch-sec_switch00001-root";

describe("Switch (RFC-0055 §8)", () => {
  it("draws a native checkbox with role switch, named by its label and described by its help", () => {
    const html = renderSurface(
      surface(
        [
          {
            id: "root",
            component: "Switch",
            props: {
              label: "Yearly prices",
              checked: { path: "/on" },
              help: "Billed once a year.",
            },
          },
        ] as SurfaceComponent[],
        { on: true },
      ),
    );
    expect(html).toContain(
      `<label data-slot="switch"><input data-slot="switch-control" role="switch" type="checkbox" id="${ID}" aria-labelledby="${ID}-label" checked data-ch-model="/on" aria-describedby="${ID}-help"><span data-slot="switch-label" id="${ID}-label">Yearly prices</span><span data-slot="switch-help" id="${ID}-help">Billed once a year.</span></label>`,
    );
    // no data-checked: the browser owns the checked state (RFC-0052's `native`)
    const own = html.slice(html.indexOf('<label data-slot="switch"'), html.indexOf("</label>"));
    expect(own).not.toMatch(/data-checked|class=/);
  });

  it("is a local input: bound, it makes its surface live and the runtime writes the data", () => {
    const html = renderSurface(
      surface(
        [
          { id: "root", component: "Stack", children: ["yearly", "price"] },
          {
            id: "yearly",
            component: "Switch",
            props: { label: "Yearly", checked: { path: "/y" } },
          },
          {
            id: "price",
            component: "Text",
            props: {
              text: { call: "if", args: { cond: { path: "/y" }, ifTrue: "90", ifFalse: "9" } },
            },
          },
        ] as SurfaceComponent[],
        { y: false },
      ),
    );
    expect(html).toContain('data-ch-model="/y"');
    expect(html).toContain("data-ch-surface=");
    dom.document.body.innerHTML = html;
    new Function(SURFACE_SCRIPT.code)();
    const input = dom.document.body.querySelector('[role="switch"]') as El;
    expect(input.checked).toBe(false);
    const price = () => dom.document.body.querySelector('[data-slot="text"]')?.textContent;
    expect(price()).toContain("9");
    input.checked = true;
    input.dispatchEvent(new dom.Event("change", { bubbles: true }));
    expect(price()).toContain("90");
    dom.document.body.innerHTML = "";
  });

  it("styles the thumb with logical insets only, so it mirrors right to left", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(path.join(here, "../src/styles/platform/live-surfaces.css"), "utf8");
    const rules = css
      .split("}")
      .filter((r) => r.includes('[data-slot="switch-control"]'))
      .join("}");
    expect(rules).toContain("inset-inline-start");
    expect(rules).not.toMatch(/\b(left|right|translate[XY]?)\s*:|translate\(/);
    expect(rules).not.toContain("data-checked");
  });
});
