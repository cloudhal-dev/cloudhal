/**
 * RFC-0052 §8: the Node tier's small DOM toolkit over happy-dom. A fragment parser, the ARIA
 * roles, idref attributes, a simplified accessible-name computation (enough to tell named from
 * unnamed; the Chrome tier checks what a browser computes) and the ARIA snapshot that the
 * server/runtime parity test compares.
 */
import { type Element, Window } from "happy-dom";

const window = new Window();

/** The HTML parsed into a detached `div` (scripts are never run: `innerHTML`). */
export function parse(html: string): Element {
  const box = window.document.createElement("div");
  box.innerHTML = html;
  return box;
}

/** WAI-ARIA 1.2 roles, abstract roles left out (an author may not use them). */
export const ARIA_ROLES: ReadonlySet<string> = new Set(
  `alert alertdialog application article banner blockquote button caption cell checkbox code
  columnheader combobox complementary contentinfo definition deletion dialog directory document
  emphasis feed figure form generic grid gridcell group heading img insertion link list listbox
  listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter
  navigation none note option paragraph presentation progressbar radio radiogroup region row
  rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong
  subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip
  tree treegrid treeitem`.split(/\s+/),
);

/** Attributes whose value is one or more ids in the same document. */
export const IDREF_ATTRS = [
  "aria-activedescendant",
  "aria-controls",
  "aria-describedby",
  "aria-details",
  "aria-errormessage",
  "aria-flowto",
  "aria-labelledby",
  "aria-owns",
  "commandfor",
  "for",
  "form",
  "interestfor",
  "list",
  "popovertarget",
] as const;

/** Every element under `root`, in document order. */
export const all = (root: Element): Element[] => [...root.querySelectorAll("*")];

/** The ids an element points at (its idref attributes, and an in-page `href="#…"`). */
export function idrefs(el: Element): { attr: string; id: string }[] {
  const out: { attr: string; id: string }[] = [];
  for (const attr of IDREF_ATTRS) {
    const v = el.getAttribute(attr);
    if (v) for (const id of v.split(" ").filter(Boolean)) out.push({ attr, id });
  }
  const href = el.tagName === "A" ? el.getAttribute("href") : null;
  if (href?.startsWith("#") && href.length > 1) out.push({ attr: "href", id: href.slice(1) });
  return out;
}

const LABELABLE = new Set(["INPUT", "SELECT", "TEXTAREA", "METER", "OUTPUT", "PROGRESS"]);

/**
 * What a keyboard or screen reader reaches as a control: buttons, links, form fields, `summary`,
 * and anything with a non-negative `tabindex` (`-1` is focusable by script only). Hidden inputs
 * are no controls.
 */
export function isInteractive(el: Element): boolean {
  const tag = el.tagName;
  if (tag === "INPUT") return el.getAttribute("type") !== "hidden";
  if (tag === "A") return el.hasAttribute("href");
  if (["BUTTON", "SELECT", "TEXTAREA", "SUMMARY"].includes(tag)) return true;
  const tabindex = el.getAttribute("tabindex");
  return tabindex !== null && Number(tabindex) >= 0;
}

/** The text an element gives its name from content: text, image alts and labelled SVGs. */
function contentText(el: Element): string {
  let out = "";
  for (const node of el.childNodes) {
    if (node.nodeType === 3) out += node.textContent;
    else if (node.nodeType === 1) {
      const child = node as Element;
      if (child.getAttribute("aria-hidden") === "true") continue;
      if (child.tagName === "IMG") out += child.getAttribute("alt") ?? "";
      else out += child.getAttribute("aria-label") ?? contentText(child);
    }
  }
  return out;
}

/**
 * A simplified accessible name: `aria-labelledby` (resolved in `scope`), `aria-label`, a
 * labelable element's `label` (by `for` or around it), `title`, then content.
 */
export function accessibleName(el: Element, scope: Element): string {
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const text = by
      .split(" ")
      .map((id) => {
        const target = scope.querySelector(`[id="${id}"]`);
        return target ? contentText(target) : "";
      })
      .join(" ")
      .trim();
    if (text) return text;
  }
  const label = el.getAttribute("aria-label")?.trim();
  if (label) return label;
  if (LABELABLE.has(el.tagName)) {
    const id = el.getAttribute("id");
    const byFor = id ? scope.querySelector(`label[for="${id}"]`) : null;
    const around = el.closest("label");
    const text = [byFor, around].map((l) => (l ? contentText(l).trim() : "")).find(Boolean);
    if (text) return text;
  }
  const title = el.getAttribute("title")?.trim();
  if (title) return title;
  return el.tagName === "INPUT" || el.tagName === "SELECT" ? "" : contentText(el).trim();
}

/** Presence states (RFC-0052 §3.3) and the native states a snapshot records. */
const STATE_ATTRS = [
  "data-open",
  "data-closed",
  "data-selected",
  "data-checked",
  "data-disabled",
  "data-invalid",
  "data-pending",
  "data-current",
  "data-playing",
  "data-complete",
  "data-low",
  "data-high",
  "data-optimum",
  "data-fallback",
  "data-active",
  "data-paused",
  "data-orientation",
  "data-ch-pending",
  "open",
  "checked",
  "disabled",
  "hidden",
  "inert",
  "tabindex",
  "role",
] as const;

/**
 * One line per element with any ARIA meaning: its tag and slot, its role, `aria-*`, `tabindex`,
 * `hidden`, `inert`, native and presence states, and its accessible name when it is a control.
 */
export function ariaSnapshot(root: Element): string[] {
  const out: string[] = [];
  for (const el of all(root)) {
    const attrs = [...el.attributes]
      .map((a) => a.name)
      .filter((n) => n.startsWith("aria-") || (STATE_ATTRS as readonly string[]).includes(n))
      .sort();
    const slot = el.getAttribute("data-slot");
    if (!attrs.length && !slot && !isInteractive(el)) continue;
    const parts = attrs.map((n) => {
      const v = el.getAttribute(n);
      return v ? `${n}=${v}` : n;
    });
    if (isInteractive(el)) parts.push(`name=${JSON.stringify(accessibleName(el, root))}`);
    out.push(`${el.tagName.toLowerCase()}${slot ? `[${slot}]` : ""} ${parts.join(" ")}`.trim());
  }
  return out;
}
