/**
 * RFC-0052 §8's Chrome tier: the in-page half of a pattern check, `window.__a11y`. Injected by
 * DevTools before the page's own scripts (`Page.addScriptToEvaluateOnNewDocument`, which the
 * page's CSP does not apply to), and called by name from Node (`Tab.call`). Elements cross the
 * boundary as numbers: a WeakMap registry, so the page's DOM is never marked.
 *
 * The widget under test is `#a11y-root` (the gallery case); `#a11y-start` is the harness's focus
 * start before it. Plain source text, run in the page; it never touches the page's own state.
 */
export const PROBE = String.raw`(() => {
  if (window.__a11y) return;
  const ids = new WeakMap(), els = [];
  const idOf = (e) => { if (!(e instanceof Element)) return null; let n = ids.get(e); if (n === undefined) { n = els.length; els.push(e); ids.set(e, n); } return n; };
  const el = (n) => (typeof n === "number" ? els[n] || null : null);
  const root = () => document.getElementById("a11y-root") || document.body;
  const scope = (n) => el(n) || root();
  const isInert = (e) => { for (let x = e; x; x = x.parentElement) if (x.inert) return true; return false; };
  const short = (e) => { const t = (e.getAttribute("aria-label") || e.textContent || "").slice(0, 60).trim().replace(/\s+/g, " "); return t.length > 30 ? t.slice(0, 30) + "…" : t; };
  const describe = (e) => {
    if (!e) return "nothing (the body)";
    const slot = e.getAttribute("data-slot"), name = short(e);
    return "<" + e.tagName.toLowerCase() + (slot ? " " + slot : "") + (e.id ? " #" + e.id : "") + ">" + (name ? ' "' + name + '"' : "");
  };
  const active = () => { const a = document.activeElement; return a && a !== document.body && a !== document.documentElement ? idOf(a) : null; };
  const FOCUSABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,details>summary:first-of-type,[tabindex],[contenteditable=""],[contenteditable="true"]';
  const visible = (e) => e.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true });
  // Chrome makes a scroll container with nothing focusable inside a tab stop of its own.
  const scroller = (e) => { const s = getComputedStyle(e); const over = (v) => v === "auto" || v === "scroll";
    return ((over(s.overflowX) && e.scrollWidth > e.clientWidth) || (over(s.overflowY) && e.scrollHeight > e.clientHeight)) && !e.querySelector(FOCUSABLE); };
  const tabbable = (e) => (e.matches(FOCUSABLE) ? !e.disabled && e.tabIndex >= 0 : scroller(e)) && visible(e) && !isInert(e);
  // Document order; a native radio group is one stop, on its checked radio (else its first).
  const tabStops = (within) => {
    const out = [], groups = new Map();
    for (const e of within.querySelectorAll("*")) {
      if (!tabbable(e)) continue;
      if (e instanceof HTMLInputElement && e.type === "radio" && e.name) {
        const key = e.name;
        if (groups.has(key)) { if (e.checked) out[groups.get(key)] = e; continue; }
        groups.set(key, out.length);
      }
      out.push(e);
    }
    return out.map(idOf);
  };
  const REFS = ["aria-activedescendant","aria-controls","aria-describedby","aria-details","aria-errormessage","aria-flowto","aria-labelledby","aria-owns","commandfor","interestfor","popovertarget"];
  const dangling = () => { const out = [];
    for (const e of root().querySelectorAll("*")) for (const a of REFS) { const v = e.getAttribute(a); if (!v) continue;
      for (const id of v.split(" ")) if (id && !document.getElementById(id)) out.push(describe(e) + " " + a + '="' + id + '"'); }
    return out; };
  const STATES = ["role","tabindex","hidden","inert","open","disabled","data-open","data-closed","data-selected","data-checked","data-current","data-ch-pending","data-state"];
  const snapshot = () => { const out = [];
    for (const e of root().querySelectorAll("*")) {
      const names = e.getAttributeNames().filter((n) => n.startsWith("aria-") || STATES.includes(n)).sort();
      const live = [];
      if (e instanceof HTMLInputElement && (e.type === "radio" || e.type === "checkbox")) live.push("checked=" + e.checked);
      if (e instanceof HTMLInputElement && e.type === "range") live.push("value=" + e.value);
      if (e instanceof HTMLDetailsElement || e instanceof HTMLDialogElement) live.push("open=" + e.open);
      if (e.hasAttribute("popover")) live.push("popover-open=" + e.matches(":popover-open"));
      if (e === document.activeElement) live.push("focused");
      if (!names.length && !live.length) continue;
      const slot = e.getAttribute("data-slot");
      out.push(e.tagName.toLowerCase() + (slot ? "[" + slot + "]" : "") + (e.id ? "#" + e.id : "") + " " + names.map((n) => { const v = e.getAttribute(n); return v ? n + "=" + v : n; }).concat(live).join(" "));
    }
    return out; };
  const rectOf = (rs) => { const r = rs.filter((x) => x.width > 0 && x.height > 0); if (!r.length) return null;
    const left = Math.min(...r.map((x) => x.left)), top = Math.min(...r.map((x) => x.top));
    return { x: left, y: top, width: Math.max(...r.map((x) => x.right)) - left, height: Math.max(...r.map((x) => x.bottom)) - top }; };
  // The focused control's box (its label's when the control itself is visually hidden, as a
  // segmented radio is), and the region to capture: both, 6 px around, in page coordinates.
  const box = (n) => { const e = el(n); if (!e) return null;
    const own = e.getBoundingClientRect(), lab = (e.labels && e.labels[0]) || e.closest("label");
    const shown = own.width >= 4 && own.height >= 4 ? own : lab ? lab.getBoundingClientRect() : own;
    const all = rectOf([own, shown].concat(lab ? [lab.getBoundingClientRect()] : [])), ring = rectOf([shown]);
    if (!all || !ring) return null;
    const x = Math.max(0, Math.floor(all.x + scrollX - 6)), y = Math.max(0, Math.floor(all.y + scrollY - 6));
    return { own: { width: ring.width, height: ring.height }, clip: { x, y, width: Math.ceil(all.width + 12), height: Math.ceil(all.height + 12) } }; };
  const frames = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))), new Promise((r) => setTimeout(() => r(true), 120))]);
  window.__a11y = {
    start: () => idOf(document.getElementById("a11y-start")),
    one: (sel, within) => idOf(scope(within).querySelector(sel)),
    all: (sel, within) => [...scope(within).querySelectorAll(sel)].map(idOf),
    active, describe: (n) => describe(el(n)), element: (n) => el(n),
    attr: (n, a) => (el(n) ? el(n).getAttribute(a) : null),
    prop: (n, p) => { const v = el(n) ? el(n)[p] : null; return v === undefined || typeof v === "object" || typeof v === "function" ? null : v; },
    matches: (n, s) => !!el(n) && el(n).matches(s),
    text: (n) => (el(n) ? (el(n).textContent || "").trim() : ""),
    contains: (a, b) => !!el(a) && !!el(b) && el(a).contains(el(b)),
    focus: (n) => { if (el(n)) el(n).focus(); return active(); },
    blur: (n) => { if (el(n)) el(n).blur(); return active(); },
    hiddenFromAT: (n) => { const e = el(n); return !!e && (!!e.closest('[aria-hidden="true"]') || isInert(e)); },
    tabStops: (within) => tabStops(scope(within)),
    dangling, snapshot, box, frames,
    csp: () => (window.__chCsp || []).map((v) => ({ directive: v.directive, blocked: v.blocked, sample: v.sample, report: v.report })),
  };
})();`;
