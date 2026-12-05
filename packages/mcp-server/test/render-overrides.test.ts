// @vitest-environment happy-dom
/**
 * render_page's `override-slots` and `tabs-module` checks (RFC-0052 §5–§6,
 * src/render/checks/scripts.ts) on their own: a preview's marker before a theme's Tabs names the
 * slots it lacks; a tablist still pending after load is flagged, except on the static preview.
 */
import { afterEach, describe, expect, it } from "vitest";
import { SCRIPT_CHECKS } from "../src/render/checks/scripts.ts";

const dom = globalThis as unknown as {
  document: { head: { innerHTML: string }; body: { innerHTML: string } };
};

async function run(html: string, id: string, head = ""): Promise<string[]> {
  dom.document.head.innerHTML = head;
  dom.document.body.innerHTML = html;
  const found: string[] = [];
  const add = (check: string, _el: unknown, note: string) => found.push(`${check}: ${note}`);
  // Constructing a Function from the part's source (tests only; Workers forbid eval).
  const checks = new Function(
    "document",
    "window",
    "add",
    "clip",
    `return (async () => {${SCRIPT_CHECKS}})();`,
  );
  await checks(dom.document, {}, add, (s: string, n: number) => s.slice(0, n));
  return found.filter((f) => f.startsWith(`${id}: `));
}

afterEach(() => {
  dom.document.head.innerHTML = "";
  dom.document.body.innerHTML = "";
});

const MARKER =
  '<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="srf_a-t" data-component="Tabs"></template>';

describe("override-slots", () => {
  it("names the slots a theme's Tabs lacks", async () => {
    const found = await run(
      `<section data-section-id="sec_a">${MARKER}<div class="my-tabs" data-slot="tabs"><div role="tablist"><button>One</button></div><div data-slot="tabs-panel">One</div></div></section>`,
      "override-slots",
    );
    expect(found).toEqual([
      "override-slots: the theme's Tabs lacks tabs-list, tabs-tab; its runtime module won't bind (spread slots(part) from its props)",
    ]);
  });

  it("passes when the root and its subtree carry every slot", async () => {
    const found = await run(
      `${MARKER}<div data-slot="tabs"><div data-slot="tabs-list" role="tablist"><button data-slot="tabs-tab">One</button></div><div data-slot="tabs-panel">One</div></div>`,
      "override-slots",
    );
    expect(found).toEqual([]);
  });
});

describe("tabs-module", () => {
  const PENDING =
    '<div data-slot="tabs"><div data-slot="tabs-list" role="tablist" data-ch-pending><button data-slot="tabs-tab">One</button></div></div>';

  it("flags a tablist still pending after load", async () => {
    expect(await run(PENDING, "tabs-module")).toEqual([
      "tabs-module: its tabs never bound: the tabs module did not run, so they select nothing",
    ]);
  });

  it("passes a bound tablist, and asks nothing of the static preview", async () => {
    expect(await run(PENDING.replace(" data-ch-pending", ""), "tabs-module")).toEqual([]);
    const preview = '<meta name="generator" content="Cloudhal preview">';
    expect(await run(PENDING, "tabs-module", preview)).toEqual([]);
  });
});
