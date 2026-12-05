/**
 * In-page checks, part of `RENDER_CHECK_SCRIPT`: surface-broken, block-dropped, override-slots,
 * script-blocked, tabs-module.
 * Plain source text, run inside the page; it shares the script's locals (see ./index.ts).
 */

/**
 * Runs in the page before any of its own scripts (`Page.addScriptToEvaluateOnNewDocument`):
 * keeps the Content-Security-Policy violations the page raises while it loads, which the
 * `script-blocked` check reads. Report-only ones (`cloudhal dev`) are kept too.
 */
export const CSP_LISTENER = String.raw`(() => {
  const seen = (window.__chCsp = []);
  window.addEventListener("securitypolicyviolation", (e) => {
    if (seen.length < 50)
      seen.push({ directive: e.effectiveDirective || e.violatedDirective || "", blocked: e.blockedURI || "", sample: e.sample || "", line: e.lineNumber || 0, report: e.disposition === "report", el: e.target instanceof Element ? e.target : null });
  }, true);
})();`;

export const SCRIPT_CHECKS = String.raw`  // surface-broken: a body surface the preview could not draw (RFC-0020 §5), or a component in one
  // with an unknown block type or props that do not fit it. Theme blocks the preview leaves to the
  // site are fine.
  for (const el of document.querySelectorAll(".ch-surface-problem")) {
    const why = [...el.querySelectorAll("li")].map((li) => (li.textContent || "").trim()).filter(Boolean);
    add("surface-broken", el, why.length ? why.slice(0, 3).join("; ") : "this interactive block cannot be shown");
  }
  for (const el of document.querySelectorAll(".ch-block--missing")) {
    const text = (el.textContent || "").trim();
    if (!/shown by the theme on the site$/.test(text)) add("surface-broken", el, text);
  }

  // block-dropped (RFC-0051 §4): stored content that no longer fits the catalog. A preview draws a
  // placeholder (div.ch-dropped, with what did not check), the live site an inert marker
  // (<template data-ch-dropped data-reason>, reason only); both name the node and the reason.
  for (const el of document.querySelectorAll("[data-ch-dropped]")) {
    const comp = el.getAttribute("data-component");
    const first = el.querySelector(".ch-dropped__issues code");
    const issue = first ? (first.textContent || "").trim() : "";
    const note = (comp ? comp + " " : "") + (el.getAttribute("data-ch-dropped") || "") + " (" + (el.getAttribute("data-reason") || "") + ")";
    add("block-dropped", el, note + (issue ? ": " + clip(issue, 80) : "") + "; repair it with patch_draft");
  }

  // override-slots (RFC-0052 §5): a preview writes <template data-ch-expects data-ch-for> before a
  // theme's own component for a primitive whose runtime module binds by slot; the element after it
  // (itself or its subtree, children included) must carry every listed data-slot.
  for (const m of document.querySelectorAll("template[data-ch-expects]")) {
    const el = m.nextElementSibling;
    const seen = new Set(el ? [el, ...el.querySelectorAll("[data-slot]")].map((e) => e.getAttribute("data-slot")) : []);
    const missing = (m.getAttribute("data-ch-expects") || "").split(" ").filter((s) => s && !seen.has(s));
    if (!missing.length) continue;
    const comp = m.getAttribute("data-component") || "component";
    add("override-slots", el || m.parentElement || document.body, "the theme's " + comp + " lacks " + missing.join(", ") + "; its runtime module won't bind (spread slots(part) from its props)");
  }

  // script-blocked: scripts the page's Content-Security-Policy refused (the Site Worker sends
  // script-src 'self', so an inline <script> never runs there). A static preview runs none on
  // purpose (its own CSP), so it is not asked.
  const runsScripts = !document.querySelector('meta[name="generator"][content="Cloudhal preview"]');
  for (const v of runsScripts ? window.__chCsp || [] : []) {
    if (!/^(script-src|script-src-elem|script-src-attr|worker-src)$/.test(v.directive)) continue;
    const inline = v.blocked === "inline" || v.blocked === "eval" || !v.blocked;
    const what = inline
      ? (v.blocked === "eval" ? "eval" : "an inline script") + (v.sample ? " " + JSON.stringify(clip(v.sample.trim(), 40)) : "") + (v.line ? " at line " + v.line : "")
      : "the script " + v.blocked;
    const fix = inline ? "; ship it as a file (a .js under /_astro or public/)" : "";
    const el = v.el && v.el.isConnected ? v.el : document.body;
    add("script-blocked", el, what + (v.report ? " would be blocked on the site" : " was blocked") + " by " + v.directive + fix);
  }

  // tabs-module (RFC-0052 §6): a markup-2 tablist keeps data-ch-pending until the tabs module binds
  // it; one left after load means the module never ran (the carousel arrows' precedent). The static
  // preview runs no scripts, so it is not asked.
  for (const list of runsScripts ? document.querySelectorAll('[data-slot="tabs-list"][data-ch-pending]') : [])
    add("tabs-module", list, "its tabs never bound: the tabs module did not run, so they select nothing");
`;
