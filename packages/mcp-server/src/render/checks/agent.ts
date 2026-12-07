/**
 * In-page checks, part of `RENDER_CHECK_SCRIPT`: the `agent` group (RFC-0056 §2), the page as a
 * browser agent reads it (Lighthouse's `agentic-browsing` audits): agent-name, agent-autocomplete,
 * agent-occluded, agent-cls, agent-tool-form. Warnings in `render_page`.
 * Plain source text, run inside the page; it shares the script's locals (see ./index.ts) and
 * needs only the prelude's (`add`, `visible`, `describe`, `clip`, `W`, `H`, `settled`). Its own
 * locals stay inside one block. Scrolls the page and ends back at the top.
 */
// WebMCP's declarative budgets in Chrome (RFC-0056 invariant 5), the same the renderer draws by.
import { TOOL_BUDGETS } from "@cloudhal/core-ts/form-tools";
import { AUTOCOMPLETE_CONTACT_FIELDS, AUTOCOMPLETE_FIELDS } from "../agent-tokens.ts";

export const AGENT_CHECKS = String.raw`  {
  // Out of the accessibility tree, so out of an agent's reading of the page too.
  const agHidden = (el) => !!el.closest('[aria-hidden="true"],[inert],[hidden],dialog:not([open])');
  const agText = (n) => ((n && (n.innerText || n.textContent)) || "").trim();

  // agent-name: links, buttons and widgets an agent cannot tell apart (no accessible name). Native
  // fields (text, checkbox, radio, select, text area) are input-label's.
  const agName = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => id && document.getElementById(id)).filter(Boolean).map(agText).join(" ").trim();
    if (by) return by;
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    if (el.labels && [...el.labels].some((l) => agText(l))) return "label";
    if (el.tagName === "INPUT") {
      if (el.type === "image") return (el.getAttribute("alt") || "").trim();
      return (el.value || "").trim() || (el.type === "submit" || el.type === "reset" ? el.type : "");
    }
    if (el.tagName === "AREA") return (el.getAttribute("alt") || "").trim();
    const own = agText(el);
    if (own) return own;
    for (const n of el.querySelectorAll("img[alt],[aria-label],svg title")) {
      const t = (n.tagName === "IMG" ? n.getAttribute("alt") : n.getAttribute("aria-label") || n.textContent) || "";
      if (t.trim()) return t.trim();
    }
    return (el.getAttribute("title") || "").trim();
  };
  const AG_CONTROLS = 'a[href],area[href],button,summary,input[type=submit],input[type=button],input[type=reset],input[type=image],[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=combobox],[role=slider],[role=spinbutton],[role=textbox],[role=searchbox],[role=treeitem]';
  for (const el of document.querySelectorAll(AG_CONTROLS)) {
    if (agHidden(el) || !visible(el)) continue;
    if (!agName(el)) add("agent-name", el, "no accessible name: an agent reading the page cannot tell what it does");
  }

  // agent-autocomplete: autocomplete values a browser (and an agent filling the form) cannot read,
  // by HTML's grammar: [section-*] [shipping|billing] ([home|work|mobile|fax|pager] contact | field) [webauthn], or on/off alone.
  const AG_FIELDS = new Set(${JSON.stringify(AUTOCOMPLETE_FIELDS)});
  const AG_CONTACT = new Set(${JSON.stringify(AUTOCOMPLETE_CONTACT_FIELDS)});
  const AG_KINDS = ["home", "work", "mobile", "fax", "pager"];
  const agAutocomplete = (value) => {
    const t = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!t.length || (t.length === 1 && (t[0] === "on" || t[0] === "off"))) return "";
    let i = 0;
    if (t[i].startsWith("section-")) i++;
    if (t[i] === "shipping" || t[i] === "billing") i++;
    if (AG_KINDS.includes(t[i])) {
      i++;
      if (!AG_CONTACT.has(t[i])) return JSON.stringify(t[i] || "") + " is not a phone, email or impp field after " + JSON.stringify(t[i - 1]);
      i++;
    } else if (AG_FIELDS.has(t[i]) || AG_CONTACT.has(t[i])) i++;
    else return JSON.stringify(t[i] === undefined ? value.trim() : t[i]) + " is not an autocomplete field name";
    if (t[i] === "webauthn") i++;
    return i === t.length ? "" : JSON.stringify(t[i]) + " is out of place";
  };
  for (const el of document.querySelectorAll("input[autocomplete]:not([type=hidden]),select[autocomplete],textarea[autocomplete]")) {
    const why = agAutocomplete(el.getAttribute("autocomplete") || "");
    if (why) add("agent-autocomplete", el, clip(why, 90));
  }
  for (const f of document.querySelectorAll("form[autocomplete]")) {
    const v = (f.getAttribute("autocomplete") || "").trim().toLowerCase();
    if (v !== "on" && v !== "off") add("agent-autocomplete", f, "a form's autocomplete is on or off, not " + JSON.stringify(clip(v, 40)));
  }

  // agent-cls: layout shift before the page settled (the prelude's wait), what an agent that
  // clicks where it saw a control runs into. motion-cls also counts the reader's scroll.
  let agShift = 0;
  await new Promise((resolve) => {
    try {
      const seen = new Set();
      const take = (list) => {
        for (const e of list) {
          if (seen.has(e)) continue;
          seen.add(e);
          if (!e.hadRecentInput && e.startTime <= settled) agShift += e.value;
        }
      };
      const obs = new PerformanceObserver((l) => take(l.getEntries()));
      obs.observe({ type: "layout-shift", buffered: true });
      setTimeout(() => { take(obs.takeRecords()); obs.disconnect(); resolve(); }, 60);
    } catch { resolve(); }
  });
  if (agShift > 0.1) add("agent-cls", document.body, "layout shift " + agShift.toFixed(2) + " while the page loads (good is 0.1 or less); an agent clicks where a control used to be");

  // agent-occluded: a control another element covers at its centre point, where an agent clicks.
  // The page is walked half a viewport at a time; a control is tested when its centre is in the
  // middle half of the viewport (away from sticky headers and bottom bars), or anywhere on it at
  // the page's top and end, where nothing more can scroll into place.
  const agTargets = [...document.querySelectorAll('a[href],button,summary,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=switch],[role=tab]')]
    .filter((el) => !agHidden(el) && !el.disabled && visible(el) && getComputedStyle(el).pointerEvents !== "none")
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; })
    .slice(0, 150);
  const agLeft = new Set(agTargets);
  const agFrame = () => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 100); });
  // A point an ancestor's overflow hides (a carousel's next slide): an agent scrolls that first.
  const agClipped = (el, x, y) => {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const o = getComputedStyle(e);
      if (o.overflowX === "visible" && o.overflowY === "visible") continue;
      const r = e.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true;
    }
    return false;
  };
  const agStep = Math.max(1, Math.round(H / 2));
  for (let n = 0; n < 24 && agLeft.size; n++) {
    window.scrollTo(0, n * agStep);
    await agFrame();
    const y = window.scrollY || 0;
    const atEnd = y + H >= document.documentElement.scrollHeight - 1;
    const lo = y <= 0 ? -Infinity : H / 4, hi = atEnd ? Infinity : (H * 3) / 4;
    for (const el of [...agLeft]) {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cy < lo || cy > hi) continue;
      agLeft.delete(el);
      if (cx < 0 || cx > W || cy < 0 || cy > H) continue;
      const hit = document.elementFromPoint(cx, cy);
      if (!hit || hit === el || el.contains(hit)) continue;
      const label = hit.closest("label");
      if (label && (label.control === el || (el.labels && [...el.labels].includes(label)))) continue;
      if (agClipped(el, cx, cy)) continue;
      add("agent-occluded", el, "covered at its centre by " + clip(describe(hit), 70));
    }
    if (atEnd) break;
  }
  window.scrollTo(0, 0);
  await agFrame();

  // agent-tool-form: WebMCP's declarative forms (inert until RFC-0056 phase B): a valid unique
  // toolname, a tooldescription, a toolparamdescription on every field, within Chrome's budgets,
  // and toolautosubmit only where nothing personal or a consent box is asked.
  const AG_TOOL = /^[a-z][a-z0-9_]{0,${TOOL_BUDGETS.name - 1}}$/;
  const agTools = new Map();
  for (const f of document.querySelectorAll("form[toolname]")) {
    const tool = f.getAttribute("toolname") || "";
    if (!AG_TOOL.test(tool)) add("agent-tool-form", f, "toolname " + JSON.stringify(clip(tool, 40)) + " is not a-z, 0-9 and _ starting with a letter, at most ${TOOL_BUDGETS.name}");
    if (agTools.has(tool)) add("agent-tool-form", f, "a second form named " + JSON.stringify(clip(tool, 40)));
    agTools.set(tool, f);
    const said = (f.getAttribute("tooldescription") || "").trim();
    if (!said) add("agent-tool-form", f, "no tooldescription");
    else if (said.length > ${TOOL_BUDGETS.description}) add("agent-tool-form", f, "tooldescription is " + said.length + " characters (at most ${TOOL_BUDGETS.description})");
    const fields = [...f.elements].filter((c) => c.name && !/^(hidden|submit|button|reset|image)$/.test(c.type || "") && !/^(FIELDSET|OUTPUT|OBJECT)$/.test(c.tagName));
    const bare = [...new Set(fields.filter((c) => !(c.getAttribute("toolparamdescription") || "").trim()).map((c) => c.name))];
    if (bare.length) add("agent-tool-form", f, "no toolparamdescription on " + clip(bare.join(", "), 80));
    const long = fields.filter((c) => (c.getAttribute("toolparamdescription") || "").trim().length > ${TOOL_BUDGETS.parameter});
    if (long.length) add("agent-tool-form", long[0], "toolparamdescription over ${TOOL_BUDGETS.parameter} characters");
    if (f.hasAttribute("toolautosubmit")) {
      const personal = /^(name|given-name|family-name|email|tel|street-address|address-line1|address-line2|postal-code|bday)$/;
      const asks = fields.find((c) => c.type === "checkbox" || c.type === "email" || c.type === "tel" || personal.test((c.getAttribute("autocomplete") || "").trim().toLowerCase()));
      if (asks) add("agent-tool-form", f, "toolautosubmit on a form that asks for " + JSON.stringify(asks.name) + "; an agent must leave personal data and consent for the person to review");
    }
  }
  }
`;
