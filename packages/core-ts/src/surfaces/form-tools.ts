/**
 * RFC-0056 §3: a published Form as a WebMCP tool. With the site's `agents.webmcp` on, the renderer
 * draws WebMCP's declarative attributes from these rules, so a reader's browser agent can fill the
 * form for them; the reader still reviews and sends it.
 *
 * - `toolname` on the `<form>`: the Form's component id as `[a-z][a-z0-9_]{0,29}`, unique on the
 *   page (`formToolNames`, in the page's Form order);
 * - `tooldescription` on the `<form>`: a platform sentence per purpose naming the site, then the
 *   Form's title (its first Heading), at most 500 characters (`formToolDescription`);
 * - `toolparamdescription` on each field: its help, else its label, at most 150 characters
 *   (`formToolParam`; the checks refuse a longer help inside a Form, `checks/forms.ts`);
 * - `toolautosubmit`: platform-decided, never a prop (`formAutoSubmits`). Never on a form with a
 *   consent box, a personal-data field or a `redirect`, and only for the search-like purposes in
 *   `AUTOSUBMIT_PURPOSES`, which today is none: every RFC-0053 purpose sends something to a person.
 *
 * Every text is platform text or text the Form's checks already passed (RFC-0053's deny-list).
 * Loops over characters only, no regular expression (AGENTS.md rule 13). Pure and Worker-safe.
 */

/** Chrome's budgets for a tool's name, description and each parameter's description. */
export const TOOL_BUDGETS = { name: 30, description: 500, parameter: 150 } as const;

/** The longest site name a description carries (`Site.name` may be 200). */
const SITE_NAME_MAX = 100;

/**
 * The purposes that may submit on an agent's call, when nothing else forbids it. Empty: RFC-0053's
 * purposes all send the reader's words to a person, so the reader always presses send.
 */
export const AUTOSUBMIT_PURPOSES: readonly string[] = [];

/** `autocomplete` tokens that ask for personal data (RFC-0053 §1's closed list). */
export const PERSONAL_AUTOCOMPLETE: ReadonlySet<string> = new Set([
  "name",
  "given-name",
  "family-name",
  "email",
  "tel",
  "street-address",
  "address-line1",
  "address-line2",
  "address-level1",
  "address-level2",
  "postal-code",
  "country-name",
  "bday",
]);

/** TextField kinds that ask for personal data. */
const PERSONAL_KINDS: ReadonlySet<string> = new Set(["email", "tel"]);

/** The platform's sentence per purpose; `{site}` is the site's name. */
const PURPOSE_SENTENCES: Readonly<Record<string, (site: string) => string>> = {
  contact: (site) => `Send a message to ${site}.`,
  feedback: (site) => `Send feedback to ${site}.`,
  quote: (site) => `Ask ${site} for a quote.`,
  rsvp: (site) => `Answer ${site}'s invitation.`,
};
const OTHER_SENTENCE = (site: string) => `Send this form to ${site}.`;
const REVIEW = "The reader reviews the answers and sends the form.";

const isSpace = (c: number) => c === 32 || (c >= 9 && c <= 13) || c === 160;

/** Whitespace runs as one space, trimmed; `*` (a Heading's highlight marks) dropped. */
export function toolText(raw: string): string {
  let out = "";
  let space = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c === 42) continue;
    if (isSpace(c)) {
      space = out.length > 0;
      continue;
    }
    if (space) out += " ";
    space = false;
    out += raw[i];
  }
  return out;
}

/** At most `max` UTF-16 units, never half a surrogate pair. */
export function clipTool(text: string, max: number): string {
  if (text.length <= max) return text;
  const c = text.charCodeAt(max - 1);
  return text.slice(0, c >= 0xd800 && c <= 0xdbff ? max - 1 : max);
}

/** The tool name for a component id (`[a-z][a-z0-9-]{0,40}`), before it is made unique. */
function baseName(componentId: string): string {
  let out = "";
  for (let i = 0; i < componentId.length && out.length < TOOL_BUDGETS.name; i++) {
    const c = componentId.charCodeAt(i);
    const ok = (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
    if (ok) out += componentId[i];
    else if (out.length > 0) out += "_";
  }
  const first = out.charCodeAt(0);
  return first >= 97 && first <= 122 ? out : `form_${out}`.slice(0, TOOL_BUDGETS.name);
}

/**
 * Tool names for a page's Forms, by ref (`<surface>:<component>`, `FormInfo.ref`), in page order:
 * the component id with `-` as `_`, and `_2`, `_3`, … for a name already taken on the page.
 */
export function formToolNames(refs: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const ref of refs) {
    if (out.has(ref)) continue;
    const base = baseName(ref.slice(ref.lastIndexOf(":") + 1));
    let name = base;
    for (let n = 2; taken.has(name); n++) {
      const suffix = `_${n}`;
      name = `${base.slice(0, TOOL_BUDGETS.name - suffix.length)}${suffix}`;
    }
    taken.add(name);
    out.set(ref, name);
  }
  return out;
}

/**
 * `tooldescription`: the purpose's sentence naming the site, the Form's title when it has one, and
 * that the reader sends it. A title is a Heading (≤ 300), the rest at most 199, so the budget holds;
 * the clip is a guard.
 */
export function formToolDescription(input: {
  readonly purpose: string;
  readonly site: string;
  readonly title?: string | undefined;
}): string {
  const site = clipTool(toolText(input.site), SITE_NAME_MAX) || "this site";
  const sentence = (PURPOSE_SENTENCES[input.purpose] ?? OTHER_SENTENCE)(site);
  const title = toolText(input.title ?? "");
  return clipTool(
    [title ? `${title}:` : "", sentence, REVIEW].filter(Boolean).join(" "),
    TOOL_BUDGETS.description,
  );
}

/** `toolparamdescription`: the field's help, else its label (clipped as a guard). */
export function formToolParam(input: {
  readonly help?: unknown;
  readonly label?: unknown;
}): string {
  const help = typeof input.help === "string" ? toolText(input.help) : "";
  const label = typeof input.label === "string" ? toolText(input.label) : "";
  return clipTool(help || label, TOOL_BUDGETS.parameter);
}

/** A field as the autosubmit rule reads it. */
export interface ToolField {
  /** A TextField's `kind`. */
  readonly kind?: string | undefined;
  readonly autocomplete?: string | undefined;
}

/** Whether a field asks for personal data: an email or phone field, or a personal token. */
export const isPersonalField = (f: ToolField): boolean =>
  (f.kind !== undefined && PERSONAL_KINDS.has(f.kind)) ||
  (f.autocomplete !== undefined && PERSONAL_AUTOCOMPLETE.has(f.autocomplete));

/**
 * Invariant 2: whether the browser may send the form on an agent's call (`toolautosubmit`). Never
 * with a consent box, a personal-data field or a `redirect`; otherwise only for a purpose in
 * `purposes` (`AUTOSUBMIT_PURPOSES`, empty today).
 */
export function formAutoSubmits(
  input: {
    readonly purpose: string;
    readonly fields: readonly ToolField[];
    readonly redirect?: string | undefined;
    readonly consent?: boolean | undefined;
  },
  purposes: readonly string[] = AUTOSUBMIT_PURPOSES,
): boolean {
  if (input.consent === true || (input.redirect ?? "") !== "") return false;
  if (!purposes.includes(input.purpose)) return false;
  return !input.fields.some(isPersonalField);
}
