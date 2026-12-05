// @vitest-environment happy-dom
/**
 * render_page's `block-dropped` check (RFC-0051 §4, src/render/checks/scripts.ts) on its own: it
 * finds a preview's placeholders and the live site's markers, and names the node and the reason.
 */
import { afterEach, describe, expect, it } from "vitest";
import { SCRIPT_CHECKS } from "../src/render/checks/scripts.ts";

const dom = globalThis as unknown as { document: { body: { innerHTML: string } } };

async function run(html: string): Promise<string[]> {
  dom.document.body.innerHTML = html;
  const found: string[] = [];
  const add = (id: string, _el: unknown, note: string) => found.push(`${id}: ${note}`);
  // Constructing a Function from the part's source (tests only; Workers forbid eval).
  const checks = new Function(
    "document",
    "window",
    "add",
    "clip",
    `return (async () => {${SCRIPT_CHECKS}})();`,
  );
  await checks(dom.document, {}, add, (s: string, n: number) => s.slice(0, n));
  return found.filter((f) => f.startsWith("block-dropped: "));
}

afterEach(() => {
  dom.document.body.innerHTML = "";
});

describe("block-dropped", () => {
  it("names a preview's placeholder with its first issue", async () => {
    const found = await run(
      `<section data-section-id="sec_a"><div class="ch-dropped" data-ch-dropped="srf_a/title" data-reason="props" data-component="Heading" role="note"><p class="ch-dropped__title">Heading is not shown</p><ul class="ch-dropped__issues"><li><code>/components/2/props/level must be integer</code></li></ul></div></section>`,
    );
    expect(found).toEqual([
      "block-dropped: Heading srf_a/title (props): /components/2/props/level must be integer; repair it with patch_draft",
    ]);
  });

  it("finds the live site's reason-only markers", async () => {
    const found = await run(
      `<p>Intro</p><template data-ch-dropped="::button#1" data-reason="unknown"></template><template data-ch-dropped="sec_b" data-reason="removed"></template>`,
    );
    expect(found).toEqual([
      "block-dropped: ::button#1 (unknown); repair it with patch_draft",
      "block-dropped: sec_b (removed); repair it with patch_draft",
    ]);
  });

  it("finds nothing on a page without drops", async () => {
    expect(await run("<main><h1>Fine</h1></main>")).toEqual([]);
  });
});
