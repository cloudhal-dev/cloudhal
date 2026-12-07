/**
 * #514: `formsOn` on a published route holding a Form returns whether the site takes posts and,
 * while its protection is Turnstile, the widget's site key (which the Form draws and the route's
 * CSP allows); a pow site returns none, a site whose forms are off draws nothing.
 */
import type { Page } from "@cloudhal/core-contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

let settings: Record<string, unknown>;
vi.mock("@cloudhal/astro-renderer/runtime", () => ({
  formsBackend: async () => ({ store: { settings: async () => settings } }),
}));
const { formsOn } = await import("../src/forms-view.ts");

const page = {
  id: "page_contact01",
  siteId: "site_formsite01",
  status: "published",
  sections: [
    {
      id: "sec_contact001",
      kind: "surface",
      catalog: "blog@1",
      components: [
        { id: "root", component: "Stack", children: ["f"] },
        { id: "f", component: "Form", props: { purpose: "contact" }, children: [] },
      ],
    },
  ],
} as unknown as Page;
const input = { siteId: "site_formsite01", route: { kind: "page", page }, preview: false };

beforeEach(() => {
  settings = { enabled: true, protection: "pow", turnstileSiteKey: null };
});

describe("formsOn (#514)", () => {
  it("returns no key on a proof-of-work site", async () => {
    expect(await formsOn({}, input)).toEqual({ on: true, turnstile: null });
  });

  it("returns the site key while the protection is Turnstile", async () => {
    settings = { enabled: true, protection: "turnstile", turnstileSiteKey: "0x4AAAAAAAtest" };
    expect(await formsOn({}, input)).toEqual({ on: true, turnstile: "0x4AAAAAAAtest" });
  });

  it("draws nothing while the site's forms are off, Turnstile or not", async () => {
    settings = { enabled: false, protection: "turnstile", turnstileSiteKey: "0x4AAAAAAAtest" };
    expect(await formsOn({}, input)).toEqual({ on: false, turnstile: null });
  });

  it("fails closed when the settings cannot be read", async () => {
    settings = undefined as never;
    expect(await formsOn({}, input)).toEqual({ on: false, turnstile: null });
  });
});
