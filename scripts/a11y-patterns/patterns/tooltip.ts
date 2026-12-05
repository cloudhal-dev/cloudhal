/**
 * Cloudhal's own check, not ported: UI SDK's `checkPattern` has no tooltip at commit 2fe525fb.
 * It follows the same conventions (`../context.ts`) against our tooltip markup (RFC-0025 §3: a
 * `popover="hint"` with role tooltip, shown by `interestfor` or the overlay module's fallback).
 * What happy-dom can't do (the top layer, `interestfor`) is why it runs in Chrome (RFC-0052 §8).
 *
 * APG tooltip: https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/
 * WCAG 1.4.13 (dismissible, persistent): https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html
 */
import type { PatternContext } from "../context.ts";

const SOURCE = "APG tooltip, https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/";
const HOVER_FOCUS =
  "WCAG 1.4.13, https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html";

/** Tabs from the harness's start, already focused, to `trigger`, as a keyboard user reaches it. */
async function tabTo(ctx: PatternContext, trigger: number) {
  const stops = await ctx.tabStops();
  for (let i = 0; i <= stops.indexOf(trigger); i++) await ctx.press("Tab", { leave: true });
  return (await ctx.active()) === trigger;
}

/** Tooltip: described trigger, shown on keyboard focus, hidden by Escape and when focus leaves. */
export async function tooltip(ctx: PatternContext): Promise<void> {
  const tip = await ctx.one('[role="tooltip"]');
  const id = tip === null ? null : await ctx.attr(tip, "id");
  const trigger = id ? await ctx.one(`[aria-describedby~=${JSON.stringify(id)}]`) : null;
  if (tip === null || trigger === null) {
    ctx.problems.add(`the case has no tooltip described on a trigger to check (${SOURCE}).`);
    return;
  }
  const shown = () => ctx.matches(tip, ":popover-open");
  const hidden = async () => !(await shown());
  const text = await ctx.text(tip);
  if (!(await ctx.ax(trigger)).description.includes(text))
    await ctx.flag(
      trigger,
      `isn't described by its tooltip's text "${text}" (aria-describedby, ${SOURCE}).`,
    );
  if (await shown())
    await ctx.flag(tip, `is shown before the reader shows any interest (${SOURCE}).`);
  await ctx.tabWalk();
  // From the start, with the tooltip hidden, so showing it is the keyboard's doing.
  await ctx.focus(await ctx.start());
  if (!(await ctx.until(hidden, 1500)))
    await ctx.flag(tip, `stays shown after focus left its trigger (${SOURCE}).`);
  if (!(await tabTo(ctx, trigger))) {
    await ctx.flag(trigger, `Tab never reached it (${SOURCE}).`);
    return;
  }
  if (!(await ctx.until(shown, 2000))) {
    await ctx.flag(trigger, `keyboard focus should show its tooltip (${SOURCE}).`);
    return;
  }
  // A hidden popover isn't in the accessibility tree, so its role is read while it shows.
  if ((await ctx.ax(tip)).role !== "tooltip")
    await ctx.flag(tip, `is not exposed as a tooltip (${SOURCE}).`);
  await ctx.press("Shift+Tab", { leave: true });
  if (!(await ctx.until(hidden, 1500)))
    await ctx.flag(tip, `stays shown after focus left its trigger (${SOURCE}).`);
  await ctx.press("Tab");
  if ((await ctx.active()) !== trigger || !(await ctx.until(shown, 2000))) {
    await ctx.flag(trigger, `Tab back should focus it and show its tooltip again (${SOURCE}).`);
    return;
  }
  await ctx.press("Escape");
  if (!(await ctx.until(hidden, 1000)))
    await ctx.flag(tip, `Escape should hide it (${HOVER_FOCUS}).`);
  if ((await ctx.active()) !== trigger)
    await ctx.flag(
      trigger,
      `Escape moved focus to ${await ctx.describe(await ctx.active())}; it only hides the tooltip (${SOURCE}).`,
    );
}
