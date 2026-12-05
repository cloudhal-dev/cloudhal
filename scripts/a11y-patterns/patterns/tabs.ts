/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui), files
 * packages/core/src/testing/pattern-lists.ts (`tabs`, `checkPanels`) and
 * packages/core/src/testing/composite.ts (`checkNavigation`, `expectStep`, `returnTo`), at commit
 * 2fe525fb2823fa92d43477a264bb7a2186b25b2c. Copyright 2026 Vercel, Inc. Licensed under the
 * Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified by Cloudhal: mapped onto markup 2's Tabs (RFC-0052 §6: `data-slot` parts, the panels
 * `hidden="until-found"` until selected), roles, names and selected states read from Chrome's
 * accessibility tree, driven with real keys, the horizontal arrows mirrored on right-to-left pages.
 * Our tabs activate automatically and are never disabled, so a step that moves focus must also
 * select, and Enter and Space have nothing left to activate.
 *
 * APG tabs: https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
 */
import type { PatternContext } from "../context.ts";
import { arrowsFor, type KeyName } from "../keys.ts";

const SOURCE = "APG tabs, https://www.w3.org/WAI/ARIA/apg/patterns/tabs/";

const isSelected = async (ctx: PatternContext, h: number) =>
  (await ctx.attr(h, "aria-selected")) === "true";

async function selectedOf(ctx: PatternContext, tabs: readonly number[]): Promise<number[]> {
  const out: number[] = [];
  for (const t of tabs) if (await isSelected(ctx, t)) out.push(t);
  return out;
}

/** The tabpanel a tab names with `aria-controls`, or null. */
async function panelOf(ctx: PatternContext, tab: number): Promise<number | null> {
  const id = await ctx.attr(tab, "aria-controls");
  return id ? ctx.one(`[id="${id.replaceAll('"', '\\"')}"]`) : null;
}

/**
 * The active tab names its tabpanel with `aria-controls`, every panel a tab names is a tabpanel
 * labelled by that tab, and only the active tab's panel is shown.
 */
async function checkPanels(ctx: PatternContext, tabs: readonly number[]) {
  for (const tab of tabs) {
    const panel = await panelOf(ctx, tab);
    const selected = await isSelected(ctx, tab);
    if (panel === null) {
      if (selected)
        await ctx.flag(tab, `is active but names no tabpanel with aria-controls (${SOURCE}).`);
      continue;
    }
    if ((await ctx.attr(panel, "role")) !== "tabpanel") {
      await ctx.flag(
        tab,
        `aria-controls points at ${await ctx.describe(panel)}, which isn't a tabpanel (${SOURCE}).`,
      );
      continue;
    }
    const id = await ctx.attr(tab, "id");
    const by = ((await ctx.attr(panel, "aria-labelledby")) ?? "").split(" ");
    if (!id || !by.includes(id))
      await ctx.flag(
        panel,
        `is labelled by its tab, ${await ctx.describe(tab)}, with aria-labelledby (${SOURCE}).`,
      );
    const shown = (await ctx.attr(panel, "hidden")) === null;
    if (shown !== selected)
      await ctx.flag(
        panel,
        `is ${shown ? "shown" : "hidden"} while its tab is ${selected ? "" : "not "}active; only the active tab's panel shows (${SOURCE}).`,
      );
  }
}

/** Roles, names and states: a named tablist of tabs, exactly one of them active. */
async function checkStructure(ctx: PatternContext, list: number, tabs: readonly number[]) {
  const ax = await ctx.ax(list);
  if (ax.role !== "tablist")
    await ctx.flag(list, `is exposed as "${ax.role}", not a tablist (${SOURCE}).`);
  if (!ax.name)
    await ctx.flag(
      list,
      `has no accessible name; aria-label or aria-labelledby names a tablist (${SOURCE}).`,
    );
  for (const t of tabs) {
    const tax = await ctx.ax(t);
    if (tax.role !== "tab")
      await ctx.flag(t, `is exposed as "${tax.role}", not a tab (${SOURCE}).`);
    if (!tax.name) await ctx.flag(t, `has no accessible name (${SOURCE}).`);
    const state = await ctx.attr(t, "aria-selected");
    if (state !== "true" && state !== "false")
      await ctx.flag(
        t,
        `has no aria-selected; the active tab has aria-selected="true" and the others "false" (${SOURCE}).`,
      );
  }
  const selected = await selectedOf(ctx, tabs);
  if (selected.length !== 1)
    await ctx.flag(list, `has ${selected.length} selected tabs; one tab is active (${SOURCE}).`);
  // One tab stop in the list, on the active tab.
  const stops = await ctx.tabStops(list);
  if (stops.length !== 1)
    await ctx.flag(
      list,
      `has ${stops.length} tab stops; a tablist is one stop, its active tab (${SOURCE}).`,
    );
  else if (selected[0] !== undefined && stops[0] !== selected[0])
    await ctx.flag(
      stops[0] ?? null,
      `takes Tab, but the active tab, ${await ctx.describe(selected[0])}, should (${SOURCE}).`,
    );
}

/** Presses `key` and checks focus went to `want` (an index into `tabs`), which it also selected. */
async function step(ctx: PatternContext, tabs: readonly number[], key: KeyName, want: number) {
  const from = await ctx.active();
  const target = tabs[want] ?? null;
  await ctx.press(key);
  const to = await ctx.active();
  if (to === null || to !== target) {
    const outcome = to === from ? "focus stayed" : `focus went to ${await ctx.describe(to)}`;
    await ctx.flag(
      from,
      `${key} should move focus to ${await ctx.describe(target)}, but ${outcome} (${SOURCE}).`,
    );
    return to !== null && tabs.includes(to);
  }
  if (!(await isSelected(ctx, to)))
    await ctx.flag(
      to,
      `${key} moved focus here but didn't activate it; these tabs activate on focus (${SOURCE}).`,
    );
  await checkPanels(ctx, tabs);
  return true;
}

/** Tabs: a named tablist, one tab stop, arrows that move and activate, wrapping, Home and End. */
export async function tabs(ctx: PatternContext): Promise<void> {
  const list = await ctx.one('[data-slot="tabs-list"]');
  const all = list === null ? [] : await ctx.all('[data-slot="tabs-tab"]', list);
  if (list === null || all.length < 2) {
    ctx.problems.add(`the case has no tablist of two or more tabs to check (${SOURCE}).`);
    return;
  }
  await checkStructure(ctx, list, all);
  await checkPanels(ctx, all);
  await ctx.tabWalk();
  const start = (await selectedOf(ctx, all))[0] ?? all[0] ?? null;
  await ctx.focus(start);
  await ctx.focusVisible(start);
  const vertical = (await ctx.attr(list, "aria-orientation")) === "vertical";
  const arrows = arrowsFor(vertical ? "vertical" : "horizontal", ctx.rtl);
  const n = all.length;
  const at = async () => all.indexOf((await ctx.active()) ?? -1);
  // Forward past the end and back past the start: the arrows wrap.
  for (let i = 0; i < n; i++)
    if (!(await step(ctx, all, arrows.next, ((await at()) + 1) % n))) return;
  for (let i = 0; i < n; i++)
    if (!(await step(ctx, all, arrows.previous, ((await at()) + n - 1) % n))) return;
  if (!(await step(ctx, all, "End", n - 1))) return;
  // Home ends on the first tab, the one the server drew active: the page is as it started.
  await step(ctx, all, "Home", 0);
}
