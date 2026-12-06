/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui), file
 * packages/core/src/testing/pattern-context.ts, at commit
 * 2fe525fb2823fa92d43477a264bb7a2186b25b2c. Copyright 2026 Vercel, Inc. Licensed under the
 * Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified by Cloudhal: the checks drive a real Chrome over the DevTools protocol instead of a
 * DOM in Node, keys are real input events, focus order and visible focus (≥ 3:1) are checked, and
 * every key records the widget's ARIA snapshot diff.
 *
 * What every pattern check shares: the problems found so far, keys pressed the way a person
 * presses them and checked after each one (focus kept, never in hidden or inert content, every id
 * reference resolving), and the walks every pattern starts with.
 */
import type { AxInfo, Tab } from "./browser.ts";
import { focusIndicator, minIndicatorPixels } from "./contrast.ts";
import type { KeyName } from "./keys.ts";
import { decodePng } from "./png.ts";
import { diffLines, type Step } from "./verdict.ts";

/** Thrown to stop pressing keys once the rest would mean nothing (focus fell to the body). */
export const stopped = new Error("the pattern check stopped pressing keys");

const KEYBOARD =
  "APG keyboard interface, https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/";
const FOCUS_ORDER = "WCAG 2.4.3, https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html";
const FOCUS_VISIBLE =
  "WCAG 2.4.7 and 2.4.13, https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html";

export interface PatternContext {
  /** The page reads right to left (`ar`). */
  readonly rtl: boolean;
  readonly problems: Set<string>;
  readonly steps: Step[];
  /** Records a problem with an element (a handle, or null for the page), once. */
  flag(handle: number | null, rule: string): Promise<void>;
  /**
   * Presses a key on the focused element, records the step, and checks focus wasn't lost (unless
   * `leave`: Tab past the last stop may leave the page), hidden, and that id references resolve.
   */
  press(key: KeyName, options?: { leave?: boolean }): Promise<void>;
  /** Focuses an element, as a script would, and waits for what that schedules. */
  focus(handle: number | null): Promise<void>;
  /** Types text into the focused field and records the step. */
  type(text: string): Promise<void>;
  /** Tab from the harness's start through the widget: the page's order, each stop's visible focus. */
  tabWalk(): Promise<void>;
  /** Checks the element shows focus: pixels that change by ≥ 3:1 between focused and not. */
  focusVisible(handle: number | null): Promise<void>;
  /** Polls `test` until it is true or `ms` pass. */
  until(test: () => Promise<boolean>, ms: number): Promise<boolean>;
  idle(ms: number): Promise<void>;
  /** Two animation frames, for what a script scheduled. */
  settle(): Promise<void>;
  one(selector: string, within?: number | null): Promise<number | null>;
  all(selector: string, within?: number | null): Promise<number[]>;
  start(): Promise<number | null>;
  active(): Promise<number | null>;
  describe(handle: number | null): Promise<string>;
  attr(handle: number, name: string): Promise<string | null>;
  prop<T extends string | number | boolean>(handle: number, name: string): Promise<T | null>;
  matches(handle: number, selector: string): Promise<boolean>;
  text(handle: number): Promise<string>;
  contains(outer: number, inner: number | null): Promise<boolean>;
  tabStops(within?: number | null): Promise<number[]>;
  ax(handle: number): Promise<AxInfo>;
}

const NO_AX: AxInfo = { ignored: true, role: "", name: "", description: "", properties: {} };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createContext(tab: Tab, rtl: boolean): PatternContext {
  const problems = new Set<string>();
  const steps: Step[] = [];
  const describe = (h: number | null) => tab.call<string>("describe", h);
  const active = () => tab.call<number | null>("active");

  const ctx: PatternContext = {
    rtl,
    problems,
    steps,
    async flag(handle, rule) {
      problems.add(`${handle === null ? "the page" : await describe(handle)}: ${rule}`);
    },
    async press(key, options = {}) {
      const before = await active();
      const was = await tab.call<string[]>("snapshot");
      await tab.key(key);
      await tab.settle();
      const after = await active();
      const diff = diffLines(was, await tab.call<string[]>("snapshot"));
      steps.push({ key, focus: await describe(after), ...diff });
      if (after === null) {
        if (options.leave) return;
        await ctx.flag(
          before,
          `after ${key}, focus fell to the body; a key never drops focus (${KEYBOARD}).`,
        );
        throw stopped;
      }
      if (await tab.call<boolean>("hiddenFromAT", after))
        await ctx.flag(
          after,
          `after ${key}, focus is inside aria-hidden or inert content, where a screen reader can't follow it.`,
        );
      for (const d of await tab.call<string[]>("dangling"))
        problems.add(
          `${d}: after ${key}, an id reference names no element in the page (ARIA idrefs).`,
        );
    },
    async type(text) {
      const was = await tab.call<string[]>("snapshot");
      await tab.type(text);
      await tab.settle();
      steps.push({
        key: `type "${text}"`,
        focus: await describe(await active()),
        ...diffLines(was, await tab.call<string[]>("snapshot")),
      });
    },
    async focus(handle) {
      if (handle === null) throw stopped;
      await tab.call("focus", handle);
      await tab.settle();
      if ((await active()) !== null) return;
      await ctx.flag(handle, "can't take focus.");
      throw stopped;
    },
    async tabWalk() {
      const stops = await ctx.tabStops();
      await ctx.focus(await ctx.start());
      for (const [i, want] of stops.entries()) {
        await ctx.press("Tab", { leave: true });
        const got = await active();
        if (got !== want) {
          problems.add(
            `Tab ${i + 1} reached ${await describe(got)}, but the page's tab order puts ${await describe(want)} there (${FOCUS_ORDER}).`,
          );
          return;
        }
        await ctx.focusVisible(want);
      }
      for (let i = stops.length - 2; i >= 0; i--) {
        await ctx.press("Shift+Tab", { leave: true });
        const got = await active();
        if (got === (stops[i] ?? null)) continue;
        problems.add(
          `Shift+Tab reached ${await describe(got)}, but going back the page's tab order puts ${await describe(stops[i] ?? null)} there (${FOCUS_ORDER}).`,
        );
        return;
      }
    },
    async focusVisible(handle) {
      if (handle === null) return;
      type Box = {
        own: { width: number; height: number };
        clip: { x: number; y: number; width: number; height: number };
      };
      const box = await tab.call<Box | null>("box", handle);
      if (!box) {
        await ctx.flag(handle, `has focus but no box on screen to show it (${FOCUS_VISIBLE}).`);
        return;
      }
      const focused = decodePng(await tab.shot(box.clip));
      await tab.call("blur", handle);
      await tab.settle();
      const plain = decodePng(await tab.shot(box.clip));
      await tab.call("focus", handle);
      await tab.settle();
      const v = focusIndicator(focused, plain, minIndicatorPixels(box.own.width, box.own.height));
      if (!v.ok)
        await ctx.flag(
          handle,
          `shows no visible focus: ${v.pixels} px change by 3:1 or more (largest change ${v.best.toFixed(2)}:1), at least ${v.needs} px needed (${FOCUS_VISIBLE}).`,
        );
    },
    async until(test, ms) {
      const end = Date.now() + ms;
      for (;;) {
        if (await test()) return true;
        if (Date.now() >= end) return false;
        await sleep(50);
      }
    },
    idle: sleep,
    settle: () => tab.settle(),
    one: (selector, within) => tab.call("one", selector, within),
    all: (selector, within) => tab.call("all", selector, within),
    start: () => tab.call("start"),
    active,
    describe,
    attr: (h, name) => tab.call("attr", h, name),
    prop: (h, name) => tab.call("prop", h, name),
    matches: (h, selector) => tab.call("matches", h, selector),
    text: (h) => tab.call("text", h),
    contains: (outer, inner) =>
      inner === null ? Promise.resolve(false) : tab.call("contains", outer, inner),
    tabStops: (within) => tab.call("tabStops", within),
    async ax(handle) {
      return (await tab.ax(handle)) ?? NO_AX;
    },
  };
  return ctx;
}
