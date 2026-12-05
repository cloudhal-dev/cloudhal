/**
 * RFC-0055 P5e: the APG switch pattern on the Switch primitive, a native checkbox with
 * `role="switch"`. Written for Cloudhal from the APG page (no UI SDK port): a named switch that
 * exposes its on/off state, which Space flips with focus kept; pressed again, it flips back. The
 * state is read from Chrome's accessibility tree and checked against the input's `checked`.
 *
 * APG switch: https://www.w3.org/WAI/ARIA/apg/patterns/switch/
 */
import type { PatternContext } from "../context.ts";

const SOURCE = "APG switch, https://www.w3.org/WAI/ARIA/apg/patterns/switch/";

/** Whether the switch is on, flagging an exposed state that says otherwise. */
async function onState(ctx: PatternContext, control: number): Promise<boolean> {
  const on = (await ctx.prop<boolean>(control, "checked")) === true;
  const exposed = (await ctx.ax(control)).properties.checked;
  if (exposed !== undefined && String(exposed) !== String(on))
    await ctx.flag(
      control,
      `tells assistive technology checked=${String(exposed)} while it is ${on ? "on" : "off"} (${SOURCE}).`,
    );
  return on;
}

/** Switch: role switch, a name, a checked state, and Space flips it with focus kept. */
export async function switchPattern(ctx: PatternContext): Promise<void> {
  const control = await ctx.one('[role="switch"]');
  if (control === null) {
    ctx.problems.add(`the case has no switch to check (${SOURCE}).`);
    return;
  }
  const ax = await ctx.ax(control);
  if (ax.role !== "switch")
    await ctx.flag(control, `is exposed as "${ax.role}", not a switch (${SOURCE}).`);
  if (!ax.name) await ctx.flag(control, `has no accessible name (${SOURCE}).`);
  if (ax.properties.checked === undefined)
    await ctx.flag(
      control,
      `exposes no checked state, so a screen reader can't tell on from off (${SOURCE}).`,
    );
  await ctx.tabWalk();
  await ctx.focus(control);
  const before = await onState(ctx, control);
  await ctx.press("Space");
  if ((await onState(ctx, control)) === before) {
    await ctx.flag(control, `Space should turn it ${before ? "off" : "on"} (${SOURCE}).`);
    return;
  }
  if ((await ctx.active()) !== control)
    await ctx.flag(
      control,
      `Space moved focus to ${await ctx.describe(await ctx.active())}; it stays on the switch (${SOURCE}).`,
    );
  await ctx.press("Space");
  if ((await onState(ctx, control)) !== before)
    await ctx.flag(
      control,
      `Space again should turn it back ${before ? "on" : "off"} (${SOURCE}).`,
    );
}
