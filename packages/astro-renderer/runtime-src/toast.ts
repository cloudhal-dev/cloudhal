/**
 * RFC-0055 §11 (P5h-c): the `toast` runtime module (`/_cloudhal/toast.<n>.js`). Agents never place
 * toasts; runtime events raise them (copy and share in `surface.<n>.js` today, RFC-0053's "Sent"
 * later), each importing this module on demand and calling `toast(text)`.
 *
 * - The page's `[data-ch-toasts][role=status]` stays a visually hidden announcer holding text only,
 *   so a screen reader hears "Copied", never "Copied Dismiss".
 * - The visible toast is `li[data-slot=toast]` in `section[data-slot=toast-region]` > `ol`, with
 *   `button[data-slot=toast-close]` named by the kit's `dismiss`: the module clones it from the
 *   region's `<template>`, which the server drew with the page's words, and writes the text into
 *   its first child. The region is `hidden` while it holds none.
 * - A toast stays 6 s plus 60 ms per character, at most 12 s. Every timer pauses while the pointer
 *   is over the region or focus is in it (`data-paused` on the region). Escape closes the focused
 *   toast; focus moves to the next one's close button, if any. At most three show: a fourth closes
 *   the oldest.
 * - `surface.<n>.js` imports it only where the region exists: a theme layout from before RFC-0055
 *   keeps the old `p.ch-toast` in the announcer, drawn by the surface module itself.
 *
 * Text goes in as `textContent` only; the words come from `data-*`. Built by
 * `node scripts/runtime-modules.ts` (never edit the generated file).
 */

type Toast = HTMLElement & { left: number; at: number; tm?: ReturnType<typeof setTimeout> };

const d = document;
let region: HTMLElement | null = null;
let hover = false;
let focus = false;

const items = () => [...(region?.querySelectorAll<Toast>('[data-slot="toast"]') ?? [])];

function run(li: Toast): void {
  li.at = Date.now();
  li.tm = setTimeout(() => close(li), li.left);
}

/** Pauses every timer while the pointer or focus is in the region; resumes when both leave. */
function sync(): void {
  const on = hover || focus;
  if (!region || on === region.hasAttribute("data-paused")) return;
  region.toggleAttribute("data-paused", on);
  for (const li of items()) {
    if (!on) run(li);
    else {
      clearTimeout(li.tm);
      li.left -= Date.now() - li.at;
    }
  }
}

function close(li: Toast): void {
  clearTimeout(li.tm);
  const inside = li.contains(d.activeElement);
  li.remove();
  const rest = items();
  if (inside) rest[0]?.querySelector("button")?.focus();
  if (region && !rest.length) {
    region.hidden = true;
    hover = focus = false;
    sync();
  }
}

function wire(r: HTMLElement): void {
  for (const ev of ["pointerenter", "pointerleave", "focusin", "focusout"])
    r.addEventListener(ev, (e) => {
      if (ev[0] === "p") hover = ev === "pointerenter";
      else
        focus = r.contains(
          ev === "focusin" ? (e.target as Node) : ((e as FocusEvent).relatedTarget as Node | null),
        );
      sync();
    });
  r.addEventListener("keydown", (e) => {
    const li = (e.target as Element).closest<Toast>('[data-slot="toast"]');
    if (e.key === "Escape" && li) close(li);
  });
  r.addEventListener("click", (e) => {
    const li = (e.target as Element)
      .closest('[data-slot="toast-close"]')
      ?.closest<Toast>('[data-slot="toast"]');
    if (li) close(li);
  });
}

/** Shows `text` as a toast and says it in the announcer. */
export function toast(text: string): void {
  if (!region) {
    region = d.querySelector('[data-slot="toast-region"]');
    if (region) wire(region);
  }
  const tpl = region?.querySelector("template")?.content.firstElementChild;
  const list = region?.querySelector("ol");
  if (!region || !tpl || !list) return;
  const say = d.querySelector("[data-ch-toasts]");
  if (say) {
    say.textContent = "";
    setTimeout(() => {
      say.textContent = text;
    }, 99);
  }
  const li = tpl.cloneNode(true) as Toast;
  (li.firstElementChild as Element).textContent = text;
  li.left = Math.min(12000, 6000 + 60 * text.length);
  list.append(li);
  region.hidden = false;
  if (!region.hasAttribute("data-paused")) run(li);
  for (const old of items().slice(0, -3)) close(old);
}
