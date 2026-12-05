/**
 * RFC-0052 §6: the `tabs` runtime module (`/_cloudhal/tabs.<n>.js`), loaded by the surface wrapper
 * for markup-2 surfaces with Tabs. The server draws the final first state (the first tab selected,
 * the other panels `hidden="until-found"`), so binding moves nothing. It binds by `data-slot` only
 * (§3 rule 9) and adds:
 *
 * - automatic activation: a click, or arrows that move focus and select (roving `tabindex`), Left
 *   and Right swapped under `:dir(rtl)`, Up and Down for a vertical list, Home and End, wrapping;
 * - `beforematch` on a hidden panel (find-in-page, a `#fragment` link) selects its tab;
 * - the selected tab's place as `--ch-active-tab-inline-start` and `--ch-active-tab-inline-size`
 *   on the list (CSSOM `style.setProperty`, which `style-src` allows), for the indicator;
 * - `data-ch-pending` removed from the list once bound.
 *
 * No HTML, URL or navigation sink. Built by `node scripts/runtime-modules.ts` (never edit the
 * generated file).
 */

const LIST = '[data-slot="tabs-list"]';
const TAB = '[data-slot="tabs-tab"]';

/** Lists already bound (a page that loads the module under two names binds once). */
const bound = new WeakSet<Element>();

function bind(list: HTMLElement): void {
  if (bound.has(list)) return;
  bound.add(list);
  // A list's own tabs: never those of Tabs nested in one of its panels.
  const tabs = [...list.querySelectorAll<HTMLElement>(TAB)].filter((t) => t.closest(LIST) === list);
  const panelOf = (t: HTMLElement): HTMLElement | null => {
    const p = document.getElementById(t.getAttribute("aria-controls") ?? "");
    return p?.matches('[data-slot="tabs-panel"]') ? p : null;
  };
  const rtl = () => list.matches(":dir(rtl)");

  const measure = () => {
    const on = tabs.find((t) => t.hasAttribute("data-selected"));
    if (!on) return;
    const l = list.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    list.style.setProperty(
      "--ch-active-tab-inline-start",
      `${rtl() ? l.right - r.right : r.left - l.left}px`,
    );
    list.style.setProperty("--ch-active-tab-inline-size", `${r.width}px`);
  };

  const select = (tab: HTMLElement, focus?: boolean) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      t.toggleAttribute("data-selected", on);
      const p = panelOf(t);
      if (!p) continue;
      p.toggleAttribute("data-selected", on);
      if (on) {
        p.removeAttribute("hidden");
        p.tabIndex = 0;
      } else {
        p.setAttribute("hidden", "until-found");
        p.removeAttribute("tabindex");
      }
    }
    if (focus) tab.focus();
    measure();
  };

  list.addEventListener("click", (e) => {
    const t = (e.target as Element).closest<HTMLElement>(TAB);
    if (t && tabs.includes(t)) select(t);
  });

  list.addEventListener("keydown", (e) => {
    const i = tabs.indexOf(e.target as HTMLElement);
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const n = tabs.length;
    const vertical =
      list.closest('[data-slot="tabs"]')?.getAttribute("data-orientation") === "vertical";
    const forward = rtl() ? -1 : 1;
    const step: Record<string, number> = vertical
      ? { ArrowDown: 1, ArrowUp: -1 }
      : { ArrowRight: forward, ArrowLeft: -forward };
    const by = step[e.key];
    const to = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : by ? (i + by + n) % n : -1;
    const tab = tabs[to];
    if (!tab) return;
    e.preventDefault();
    select(tab, true);
  });

  for (const t of tabs) panelOf(t)?.addEventListener("beforematch", () => select(t));
  if (typeof ResizeObserver === "function") {
    const watch = new ResizeObserver(measure);
    watch.observe(list);
    for (const t of tabs) watch.observe(t);
  }
  measure();
  list.removeAttribute("data-ch-pending");
}

for (const list of document.querySelectorAll<HTMLElement>(LIST)) bind(list);
