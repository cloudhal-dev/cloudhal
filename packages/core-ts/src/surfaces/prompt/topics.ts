/**
 * The on-demand topics (RFC-0054 §2): today's long rule lines, moved, not rewritten. Each is a
 * function of the catalog so its examples name the catalog's id. `forms` is RFC-0053's (stage A:
 * the field primitives in local mode; stage B: the Form and its form mode).
 */
import { ICON_GROUPS } from "../../icon-names.ts";
import { SURFACE_FUNCTIONS } from "../bindings/values.ts";
import { allowedInBody } from "../body.ts";
import type { Catalog } from "../catalog/index.ts";
import type { TopicId } from "../catalog/intent.ts";
import { MOTION_REVEALS, MOTION_STAGGER } from "../motion.ts";

/** Which blocks a body surface may use, when the theme has blocks it may not. */
function bodyBlockLines(catalog: Catalog): string[] {
  const blocks = catalog.entries().filter((e) => e.kind === "block");
  const pagesOnly = blocks.filter((e) => !allowedInBody(e)).map((e) => e.name);
  if (!pagesOnly.length) return ["Every component below may be used in a body surface."];
  const allowed = blocks.filter(allowedInBody).map((e) => e.name);
  return [
    `Every primitive may be used in a body surface, and these blocks: ${allowed.join(", ") || "none"}. These are page-section blocks only and are refused in bodies: ${pagesOnly.join(", ")}.`,
  ];
}

type Topic = (catalog: Catalog) => string[];

const TOPICS: Partial<Record<TopicId, Topic>> = {
  bindings: () => [
    `- Functions: ${SURFACE_FUNCTIONS.join(", ")}.`,
    '- `visible` (optional) shows a component only when a condition holds: {"path":"/x"}, {"eq":[a,b]}, {"ne":[a,b]}, {"gt":[a,b]}, {"lt":[a,b]}, {"gte":[a,b]}, {"lte":[a,b]}, {"and":[…]}, {"or":[…]}, {"not":…}. An operand may be a value, a {path} or a call, so computed results compare directly: a Text "Paying monthly is cheaper" with visible {"lt":[{"call":"calculate","args":{"expression":"a * 12","vars":{"a":{"path":"/monthly"}}}},{"path":"/yearly"}]}. if takes the same conditions.',
    '- A data key may load entries: {"$source":"entries","query":{"collection":"posts","filter":"category:news","sort":"newest","limit":6}}. Body surfaces cannot.',
  ],
  inputs: () => [
    '- Inputs (NumberField, TextField, TextArea, DateField, Checkbox, CheckboxGroup, RadioGroup, Switch) write only to the surface\'s data in the reader\'s browser: bind value (checked for Checkbox and Switch) with {"path"}, start it in `data` ("" for an empty number), give every input a label, and show the computed result next to it. Buttons may `append` text to a value (keypads) or `set` a computed value, e.g. {"action":"set","path":"/display","value":{"call":"calculate","args":{"expression":{"path":"/display"}}}}.',
  ],
  calculators: () => [
    "- Compute, don't promise: a total, a price for N seats or a result from the reader's choices is a call, never text such as \"calculated at checkout\". " +
      "For any result with more than one step, write the formula with `calculate` and name its inputs in `vars` (paths into the data, numbers, or a `choose`): " +
      '{"call":"calculate","args":{"expression":"seats * price * (1 + vat)","vars":{"seats":{"path":"/seats"},"price":{"call":"choose","args":{"value":{"path":"/plan"},"cases":{"basic":9,"pro":19}}},"vat":0.2}}}. ' +
      "Formulas use + - * / % ^ and parentheses; names are letters, digits and _. Wrap the result in formatNumber or formatCurrency to show it: " +
      '{"call":"formatCurrency","args":{"currency":"USD","value":{"call":"calculate","args":{…}}}}. A price without a currency keeps its cents with minDigits: {"call":"formatNumber","args":{"digits":2,"minDigits":2,"value":{"path":"/price"}}} shows 9.60, not 9.6. A blank input leaves the result empty until it is filled. ' +
      'A whole calculator: data {"kg":"","cm":""}; NumberFields {"label":"Weight","value":{"path":"/kg"},"unit":"kg"} and {"label":"Height","value":{"path":"/cm"},"unit":"cm"}; ' +
      'a Stat {"label":"BMI","value":{"call":"formatNumber","args":{"digits":1,"value":{"call":"calculate","args":{"expression":"kg / (cm/100)^2","vars":{"kg":{"path":"/kg"},"cm":{"path":"/cm"}}}}}}}. ' +
      "Other functions: formatNumber {value,digits,minDigits}, add/multiply/min/max {values}, subtract/divide {a,b}, round/floor/ceil {value,digits}, power {base,exponent}, if {cond,ifTrue,ifFalse}, sum/average/count {list,field}.",
  ],
  motion: () => [
    `- \`motion\` (optional, next to \`visible\`) animates a component with presets, never CSS: {"reveal":"rise","speed":"normal","delay":1}. "reveal" plays once as it scrolls into view: ${MOTION_REVEALS.join(", ")}. "hover": lift, scale, glow; underline (Link, Button, Card, Heading); zoom-media (Card, Image); tilt (Card, Image); magnetic (Button, Link); spotlight (Card, Band). "stagger": true on ${MOTION_STAGGER.join("/")} reveals its children one after another. "delay" 0–4 stagger steps; "speed" fast|normal|slow; "replay": true reveals again on re-entry. "scroll" moves it with the page instead (not with "reveal"): parallax or pan with "depth" -3…3 (negative moves the other way), fade-through, scale-through, rotate-through — for images, cards and decorative parts, never for text people read. split-words, split-chars and split-lines reveal a Heading or a short Text piece by piece (once, as kinetic type). "loop" (alone, decorative only): float (Image, Badge, Stat, Card), pulse (Badge, Button, Stat), gradient-shift (Card, Band), spin-slow (Image, Badge).`,
    "- Motion guides the eye: one entrance per section (a hero heading with rise and its buttons after it, a grid with stagger), hover on things people click, never on body text people are reading. The site's motion level and the reader's reduced-motion setting decide how much actually moves, and pages are complete without it.",
  ],
  effects: () => [
    'Kinetic headings: Heading "effect" highlight (marks the words *between asterisks*, else the last word), gradient-text, or rotate-words with "words" (2–6) taking turns where {words} stands in the text ("Invoices that {words}" with ["chase themselves","never get lost"]). Marquee scrolls a row of 3+ children by itself (logos, quotes); Counter counts up to "value" once as it comes into view. Anything that loops gets a pause control from the renderer; use at most two per page.',
    'Ambient backgrounds: Band (or Card, CSS kinds only) "ambient": {"kind":"aurora"|"gradient-shift"|"grain"|"beams"|"particles","preset":"dots"|"links"|"stars"|"snow"|"bubbles"|"fireflies" (particles only),"density":"low"|"medium"|"high","colors":"brand"|"accent"|"brand-accent"|"neutral","interactive":true}. One per section, best on the hero; text keeps its contrast, and readers who pause motion or ask for less see a still version.',
    'Page transitions: when the site\'s pageTransition is morph, give the same "morph" key (motion {"morph":"plan-pro"}) to an element on two pages, a card image and the article cover, a pricing card and its plan page heading, and it moves from one to the other as the reader navigates. One key per element on a page.',
  ],
  icons: () => [
    `Icons (RFC-0026), by name only: an Icon component ({"name","size","tone","label" only when it stands alone}), "icon" on Button (with "iconPosition"), Badge and Stat, and List "marker". Interface: ${ICON_GROUPS.interface.join(", ")}. Actions: ${ICON_GROUPS.actions.join(", ")}. Content: ${ICON_GROUPS.content.join(", ")}. Social: ${ICON_GROUPS.social.join(", ")}. Icons decorate text; never use one as the only way to say something.`,
  ],
  overlays: () => [
    'Overlays (Dialog, Drawer, Popover: at most 3 per section; and Lightbox) open only when the reader asks: a Button with "onClick":{"action":"open","target":"<overlay id>"}; a Button inside one with {"action":"close"} closes it. Never open one on load, on a timer or on leaving; content people read or link to belongs on a page. Dialog and Drawer need a title; give a Dialog a fallbackHref page when its content matters. A Tooltip ({"text","for":"<Button or Link id>"}) repeats what is on the page, never replaces it. A Lightbox shows images from items (asset and alt each).',
  ],
  bodies: (catalog) => [
    'Inside markdown, write a surface as a fenced block: the info string holds its id and catalog, every line one component, or a {"data":{…}} line:',
    '```surface {"id":"pricing","catalog":"' + catalog.id + '"}',
    '{"data":{"billing":"monthly"}}',
    '{"id":"root","component":"Stack","children":["t"]}',
    '{"id":"t","component":"Text","props":{"text":"Hello"}}',
    "```",
    "Body surfaces cannot load entries ($source); page surfaces can.",
    ...bodyBlockLines(catalog),
  ],
  forms: () => [
    '- Outside a Form, fields keep the reader\'s input in the browser; nothing is sent. TextArea: rows 2–12, maxLength up to 5000. DateField writes "YYYY-MM-DD" (start it at ""); min and max are days too. CheckboxGroup writes the ticked values as a list (start it at []); maxItems disables the rest once reached, and {"call":"length","args":{"value":{"path":"/picked"}}} counts them.',
    '- Count with days: {"call":"daysBetween","args":{"from":{"path":"/start"},"to":{"path":"/end"}}} and {"call":"age","args":{"birth":{"path":"/born"}}}. Leave out to (or on) for the reader\'s today; never write today into the data.',
    "- Group related fields (an address) in a Fieldset (its label is the legend), never around one field. Every field has a label; help says what to enter; bind invalid to a check to show error. required: the reader must fill it; autocomplete (email, given-name, postal-code, bday…) lets the browser fill it.",
    '- A Form sends the answers to the site\'s owner: {"component":"Form","props":{"purpose":"contact","submitLabel":"Send","successMessage":"Thanks!","privacyHref":"/privacy"}}. It holds only Stack, Grid, Fieldset, Heading, Text and 1–30 fields, and draws its own send button. Each field in it has a unique name (the key sent) and is written out, never bound or ticked in advance; no visible. Asking for passwords, card numbers, one-time codes or ID numbers is refused.',
    "- A Form is also a browser-agent tool (WebMCP): its first Heading says what it does; help (≤ 150 characters) or label describes each field. toolautosubmit is platform-decided, never a prop.",
  ],
};

/** The topics this catalog prompt has text for, in `TOPIC_IDS` order. */
export const PROMPT_TOPICS = Object.keys(TOPICS) as TopicId[];

/** A topic's section: `## Topic: <id>`, then its lines. */
export function topicText(id: TopicId, catalog: Catalog): string | undefined {
  const topic = TOPICS[id];
  return topic ? [`## Topic: ${id}`, ...topic(catalog)].join("\n") : undefined;
}
