/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui), file
 * packages/core/src/testing/pattern-controls.ts (`slider`, `checkSliderKeys`, `pressToward`), at
 * commit 2fe525fb2823fa92d43477a264bb7a2186b25b2c. Copyright 2026 Vercel, Inc. Licensed under the
 * Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified by Cloudhal: mapped onto our markup (a native `<input type="range">` in a label, with
 * the value shown in an `aria-hidden` `slider-value` output), driven in Chrome with real keys,
 * the horizontal arrows mirrored on right-to-left pages; the shown value must follow every key.
 *
 * APG slider: https://www.w3.org/WAI/ARIA/apg/patterns/slider/
 */
import type { PatternContext } from "../context.ts";
import { type KeyName, sliderKeys } from "../keys.ts";

const SOURCE = "APG slider, https://www.w3.org/WAI/ARIA/apg/patterns/slider/";

interface Thumb {
  readonly handle: number;
  readonly out: number | null;
  value(): Promise<number>;
  readonly min: number;
  readonly max: number;
}

async function thumbOf(ctx: PatternContext, handle: number): Promise<Thumb> {
  const num = async (attr: string, prop: string, fallback: number) => {
    const v = (await ctx.attr(handle, attr)) ?? (await ctx.prop<string>(handle, prop));
    return v === null || v === "" ? fallback : Number(v);
  };
  return {
    handle,
    out: await ctx.one('[data-slot="slider-value"]'),
    value: () => num("aria-valuenow", "value", Number.NaN),
    min: await num("aria-valuemin", "min", 0),
    max: await num("aria-valuemax", "max", 100),
  };
}

/** Presses `key` and checks the value went up (or down), and the shown value followed. */
async function expectChange(ctx: PatternContext, t: Thumb, key: KeyName, up: boolean) {
  const before = await t.value();
  await ctx.press(key);
  const after = await t.value();
  if (!(up ? after > before : after < before))
    await ctx.flag(
      t.handle,
      `${key} should ${up ? "raise" : "lower"} the value from ${before}, but it's ${after} (${SOURCE}).`,
    );
  await expectShown(ctx, t);
}

/** Our markup's visible value (`slider-value`) says what the slider holds. */
async function expectShown(ctx: PatternContext, t: Thumb) {
  if (t.out === null) return;
  const value = await t.value();
  const shown = await ctx.text(t.out);
  if (!shown.includes(String(value)))
    await ctx.flag(
      t.out,
      `shows "${shown}" while the slider's value is ${value}; the shown value follows it.`,
    );
}

/** Presses `key` while it moves the value toward `target`, as often as the first move fits. */
async function pressToward(ctx: PatternContext, t: Thumb, target: number, key: KeyName) {
  const below = (await t.value()) < target;
  const distance = Math.abs(target - (await t.value()));
  let presses = 1;
  for (let press = 0; press < presses && (await t.value()) !== target; press++) {
    const before = await t.value();
    await ctx.press(key);
    const moved = below ? (await t.value()) - before : before - (await t.value());
    if (moved <= 0) return;
    if (!press) presses = Math.min(200, Math.floor(distance / moved + 1e-9));
  }
}

/** Slider: a name and a value, arrows that raise and lower it, Home and End to its bounds. */
export async function slider(ctx: PatternContext): Promise<void> {
  const handle = await ctx.one('input[type="range"], [role="slider"]');
  if (handle === null) {
    ctx.problems.add(`the case has no slider to check (${SOURCE}).`);
    return;
  }
  const ax = await ctx.ax(handle);
  if (ax.role !== "slider")
    await ctx.flag(handle, `is exposed as "${ax.role}", not a slider (${SOURCE}).`);
  if (!ax.name) await ctx.flag(handle, `has no accessible name (${SOURCE}).`);
  const orientation = await ctx.attr(handle, "aria-orientation");
  if (orientation === "vertical")
    ctx.problems.add("the gallery's slider is vertical; this check reads a horizontal one.");
  await ctx.tabWalk();
  const t = await thumbOf(ctx, handle);
  const { increase, decrease } = sliderKeys(ctx.rtl);
  await ctx.focus(handle);
  const start = await t.value();
  // Up raises in either orientation; at the maximum, each pair lowers first.
  for (const [up, down] of [
    ["ArrowUp", "ArrowDown"],
    [increase, decrease],
  ] as const) {
    const atMax = (await t.value()) >= t.max;
    await expectChange(ctx, t, atMax ? down : up, !atMax);
    await expectChange(ctx, t, atMax ? up : down, atMax);
  }
  await ctx.press("End");
  if ((await t.value()) !== t.max)
    await ctx.flag(
      handle,
      `End should set the value to its maximum, ${t.max}, but it's ${await t.value()} (${SOURCE}).`,
    );
  await ctx.press("Home");
  if ((await t.value()) !== t.min)
    await ctx.flag(
      handle,
      `Home should set the value to its minimum, ${t.min}, but it's ${await t.value()} (${SOURCE}).`,
    );
  await expectShown(ctx, t);
  // Back to where it started, from the nearer end, a page at a time, then a step at a time.
  if (t.max - start < start - t.min) await ctx.press("End");
  await pressToward(ctx, t, start, (await t.value()) < start ? "PageUp" : "PageDown");
  await pressToward(ctx, t, start, (await t.value()) < start ? increase : decrease);
}
