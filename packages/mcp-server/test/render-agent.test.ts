// @vitest-environment happy-dom
/**
 * render_page's `agent` group (RFC-0056 §2, src/render/checks/agent.ts) on its own: the prelude's
 * helpers are stubbed, `elementFromPoint` and `PerformanceObserver` stand in for Chrome's layout
 * and its layout-shift entries, and every element is laid out at the viewport's centre.
 */

import { TOOL_BUDGETS } from "@cloudhal/core-ts/form-tools";
import { AUTOCOMPLETE_TOKENS, TOOL_BUDGETS as SURFACE_BUDGETS } from "@cloudhal/core-ts/surfaces";
import { afterEach, describe, expect, it } from "vitest";
import * as agentTokens from "../src/render/agent-tokens.ts";
import { AUTOCOMPLETE_CONTACT_FIELDS, AUTOCOMPLETE_FIELDS } from "../src/render/agent-tokens.ts";
import { AGENT_CHECKS } from "../src/render/checks/agent.ts";
import { checkGroup, RENDER_CHECK_GROUPS, RENDER_CHECK_IDS } from "../src/render.ts";

interface El {
  tagName: string;
  closest(selector: string): El | null;
  getBoundingClientRect(): unknown;
}
/** The happy-dom globals this test uses (the package's types have no DOM lib). */
interface Doc {
  body: { innerHTML: string };
  documentElement: { scrollHeight: number };
  querySelector(selector: string): El | null;
  elementFromPoint(x: number, y: number): El | null;
}
const dom = globalThis as unknown as { document: Doc; window: Record<string, unknown> };

const W = 1000;
const H = 800;

interface Options {
  /** What `elementFromPoint` answers: by default the element tested itself. */
  cover?: string;
  shifts?: { value: number; startTime: number; hadRecentInput?: boolean }[];
}

/** Runs the agent checks on `html`: `id: note` per finding. */
async function run(html: string, options: Options = {}): Promise<string[]> {
  dom.document.body.innerHTML = html;
  const rect = {
    left: 100,
    top: H / 2 - 10,
    right: 300,
    bottom: H / 2 + 10,
    width: 200,
    height: 20,
  };
  // `elementFromPoint` answers the element measured last (the one tested), unless covered.
  let tested: El | null = null;
  for (const el of document_all())
    el.getBoundingClientRect = () => {
      tested = el;
      return rect;
    };
  const document = new Proxy(dom.document, {
    get(target, key) {
      if (key === "elementFromPoint")
        return () => (options.cover ? dom.document.querySelector(options.cover) : tested);
      if (key === "documentElement") return { scrollHeight: H };
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const visible = () => true;
  const shifts = options.shifts ?? [];
  // The page's callback is never called here: every entry comes back through takeRecords.
  class Observer {
    observe() {}
    takeRecords() {
      return shifts;
    }
    disconnect() {}
  }
  const found: string[] = [];
  const add = (id: string, _el: unknown, note: string) => found.push(`${id}: ${note}`);
  // Constructing a Function from the part's source (tests only; Workers forbid eval).
  const checks = new Function(
    "document",
    "window",
    "getComputedStyle",
    "PerformanceObserver",
    "requestAnimationFrame",
    "W",
    "H",
    "settled",
    "add",
    "visible",
    "describe",
    "clip",
    `return (async () => {${AGENT_CHECKS}})();`,
  );
  await checks(
    document,
    { scrollTo() {}, scrollY: 0 },
    () => ({ pointerEvents: "auto" }),
    Observer,
    (f: () => void) => setTimeout(f, 0),
    W,
    H,
    1000,
    add,
    visible,
    (el: El) => el.tagName.toLowerCase(),
    (s: string) => s,
  );
  return found;
}

function document_all(): (El & { getBoundingClientRect: () => unknown })[] {
  return [
    ...(dom.document as unknown as { querySelectorAll(s: string): Iterable<El> }).querySelectorAll(
      "*",
    ),
  ] as (El & { getBoundingClientRect: () => unknown })[];
}

const only = (found: string[], id: string) => found.filter((f) => f.startsWith(`${id}: `));

afterEach(() => {
  dom.document.body.innerHTML = "";
});

describe("the agent group's ids", () => {
  it("are render_page check ids in the agent group", () => {
    for (const id of RENDER_CHECK_GROUPS.agent) {
      expect(RENDER_CHECK_IDS).toContain(id);
      expect(checkGroup(id)).toBe("agent");
    }
    expect(checkGroup("contrast")).toBeUndefined();
  });

  it("accept every autocomplete token RFC-0053's reader forms draw", () => {
    const known = new Set<string>([...AUTOCOMPLETE_FIELDS, ...AUTOCOMPLETE_CONTACT_FIELDS, "off"]);
    for (const token of AUTOCOMPLETE_TOKENS) expect(known.has(token), token).toBe(true);
  });
});

describe("agent-name", () => {
  it("names links and buttons by text, aria-label, labelledby, alt and title", async () => {
    const html = [
      `<a href="/a">Home</a>`,
      `<button aria-label="Close"></button>`,
      `<p id="l">Menu</p><button aria-labelledby="l"></button>`,
      `<a href="/b"><img alt="Logo"></a>`,
      `<a href="/c" title="Search"></a>`,
      `<input type="submit">`,
    ].join("");
    expect(only(await run(html), "agent-name")).toEqual([]);
  });

  it("finds an icon button and an empty link, but not hidden ones or native fields", async () => {
    const html = [
      `<button><svg></svg></button>`,
      `<a href="/x"></a>`,
      `<div aria-hidden="true"><button></button></div>`,
      `<input type="text">`,
      `<div role="switch"></div>`,
    ].join("");
    expect(only(await run(html), "agent-name")).toHaveLength(3);
  });
});

describe("agent-autocomplete", () => {
  const check = async (value: string) =>
    only(await run(`<input autocomplete="${value}">`), "agent-autocomplete");

  it("accepts HTML's grammar", async () => {
    for (const v of [
      "email",
      "off",
      "on",
      "given-name",
      "section-a shipping postal-code",
      "billing work tel",
      "home email",
      "username webauthn",
      "  EMAIL  ",
    ])
      expect(await check(v), v).toEqual([]);
  });

  it("names what is wrong", async () => {
    expect(await check("e-mail")).toEqual([
      'agent-autocomplete: "e-mail" is not an autocomplete field name',
    ]);
    expect(await check("work name")).toEqual([
      'agent-autocomplete: "name" is not a phone, email or impp field after "work"',
    ]);
    expect(await check("email name")).toEqual(['agent-autocomplete: "name" is out of place']);
    expect(await check("off email")).toHaveLength(1);
  });

  it("is linear on a long value", async () => {
    const started = Date.now();
    await check(`${"section-x ".repeat(10_000)}email`);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("agent-occluded", () => {
  it("passes a control that is its own hit, or hit through its label", async () => {
    expect(only(await run(`<button>Go</button>`), "agent-occluded")).toEqual([]);
  });

  it("finds a control covered by another element", async () => {
    const found = only(
      await run(`<button>Go</button><div id="banner">Cookies</div>`, { cover: "#banner" }),
      "agent-occluded",
    );
    expect(found).toEqual(["agent-occluded: covered at its centre by div"]);
  });
});

describe("agent-cls", () => {
  it("counts shifts until the page settled, without input", async () => {
    const found = await run(`<p>Text</p>`, {
      shifts: [
        { value: 0.08, startTime: 200 },
        { value: 0.05, startTime: 900 },
        { value: 0.5, startTime: 400, hadRecentInput: true },
        { value: 0.5, startTime: 5000 },
      ],
    });
    expect(only(found, "agent-cls")).toEqual([
      "agent-cls: layout shift 0.13 while the page loads (good is 0.1 or less); an agent clicks where a control used to be",
    ]);
    expect(
      only(await run(`<p>Text</p>`, { shifts: [{ value: 0.1, startTime: 1 }] }), "agent-cls"),
    ).toEqual([]);
  });
});

describe("agent-tool-form", () => {
  it("passes a complete declarative form", async () => {
    const html = `<form toolname="contact_form" tooldescription="Send a message to Example"><label>Message <textarea name="message" toolparamdescription="What to say"></textarea></label><input type="hidden" name="nodeId"><button>Send</button></form>`;
    expect(only(await run(html), "agent-tool-form")).toEqual([]);
  });

  it("finds a bad name, a missing description, bare fields, a duplicate and autosubmit with personal data", async () => {
    const html = [
      `<form toolname="Contact-Form"><input name="email" type="email" autocomplete="email"></form>`,
      `<form toolname="ok_tool" tooldescription="Search" toolautosubmit><input name="email" type="email" toolparamdescription="Your email"></form>`,
      `<form toolname="ok_tool" tooldescription="Again"><input name="q" toolparamdescription="${"x".repeat(151)}"></form>`,
    ].join("");
    const found = only(await run(html), "agent-tool-form");
    expect(found).toEqual([
      'agent-tool-form: toolname "Contact-Form" is not a-z, 0-9 and _ starting with a letter, at most 30',
      "agent-tool-form: no tooldescription",
      "agent-tool-form: no toolparamdescription on email",
      'agent-tool-form: toolautosubmit on a form that asks for "email"; an agent must leave personal data and consent for the person to review',
      'agent-tool-form: a second form named "ok_tool"',
      "agent-tool-form: toolparamdescription over 150 characters",
    ]);
  });

  it("checks by the budgets the renderer draws by, from core-ts (#553)", () => {
    expect(TOOL_BUDGETS).toBe(SURFACE_BUDGETS);
    expect(agentTokens).not.toHaveProperty("TOOL_BUDGETS");
    expect(AGENT_CHECKS).toContain(`[a-z0-9_]{0,${TOOL_BUDGETS.name - 1}}`);
    expect(AGENT_CHECKS).toContain(`said.length > ${TOOL_BUDGETS.description}`);
    expect(AGENT_CHECKS).toContain(`.length > ${TOOL_BUDGETS.parameter}`);
  });
});
