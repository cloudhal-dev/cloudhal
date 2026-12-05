/**
 * Catalog 1.1 (RFC-0052 §6, #413 P2d): the `slider` runtime module (`/_cloudhal/slider.<n>.js`),
 * loaded by the surface wrapper only for Sliders the interaction runtime does not keep in step:
 *
 * - a Slider whose value is bound to no data shows its first value until the reader moves it; here
 *   its output (`slider-value`, hidden from assistive technology) follows the input;
 * - a Slider that says its value in words (`valueText`) keeps the input's `aria-valuetext` equal to
 *   what its output shows, whether the runtime (a bound `valueText`) or this module wrote it.
 *
 * Binds by `data-slot` only (§3 rule 9). Text goes in as `textContent`; no HTML, URL or navigation
 * sink. Built by `node scripts/runtime-modules.ts` (never edit the generated file).
 */

/** Controls already bound (a page that loads the module under two names binds once). */
const bound = new WeakSet<Element>();

for (const control of document.querySelectorAll('[data-slot="slider-control"]')) {
  const input = control.querySelector<HTMLInputElement>('input[type="range"]');
  const out = control.querySelector('[data-slot="slider-value"]');
  if (!input || !out || bound.has(control)) continue;
  bound.add(control);
  // A bound output is the runtime's (`data-ch-text`); a static one follows the input here.
  if (!out.hasAttribute("data-ch-text"))
    input.addEventListener("input", () => {
      out.textContent = input.value;
    });
  if (input.hasAttribute("aria-valuetext"))
    new MutationObserver(() => input.setAttribute("aria-valuetext", out.textContent ?? "")).observe(
      out,
      { childList: true, characterData: true, subtree: true },
    );
}
