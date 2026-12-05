/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui), files
 * packages/core/src/testing/pattern-lists.ts (`radioGroup`) and
 * packages/core/src/testing/composite.ts (`checkNavigation`, `expectStep`, `returnTo`), at commit
 * 2fe525fb2823fa92d43477a264bb7a2186b25b2c. Copyright 2026 Vercel, Inc. Licensed under the
 * Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified by Cloudhal: mapped onto our markup (native radios sharing one `name` in a
 * `<fieldset>` named by its `<legend>`, which Chrome exposes as a group, accepted here in place of
 * `role="radiogroup"`), roles, names and checked states read from Chrome's accessibility tree,
 * driven with real keys, the horizontal arrows mirrored on right-to-left pages. Our radios are
 * never disabled, so the walk wraps by index.
 *
 * APG radio group: https://www.w3.org/WAI/ARIA/apg/patterns/radio/
 */
import type { PatternContext } from "../context.ts";
import { type KeyName, radioKeys } from "../keys.ts";

const SOURCE = "APG radio group, https://www.w3.org/WAI/ARIA/apg/patterns/radio/";

const isChecked = async (ctx: PatternContext, h: number) =>
  (await ctx.prop<boolean>(h, "checked")) === true;

async function checkedOf(ctx: PatternContext, radios: readonly number[]): Promise<number[]> {
  const out: number[] = [];
  for (const r of radios) if (await isChecked(ctx, r)) out.push(r);
  return out;
}

/** Roles, names and states: a named group of radios, one checked at most. */
async function checkStructure(ctx: PatternContext, group: number, radios: readonly number[]) {
  const ax = await ctx.ax(group);
  const names = new Set<string | null>();
  for (const r of radios) names.add(await ctx.attr(r, "name"));
  const native = names.size === 1 && !names.has(null);
  if (ax.role !== "radiogroup" && !(ax.role === "group" && native))
    await ctx.flag(
      group,
      `is exposed as "${ax.role}"; radios sit in a radiogroup, or a group of native radios sharing one name (${SOURCE}).`,
    );
  if (!ax.name)
    await ctx.flag(group, `has no accessible name; its legend or label names it (${SOURCE}).`);
  for (const r of radios) {
    const rax = await ctx.ax(r);
    if (rax.role !== "radio")
      await ctx.flag(r, `is exposed as "${rax.role}", not a radio (${SOURCE}).`);
    if (!rax.name) await ctx.flag(r, `has no accessible name (${SOURCE}).`);
    if (rax.properties.checked === undefined)
      await ctx.flag(r, `exposes no checked state (${SOURCE}).`);
  }
  const checked = await checkedOf(ctx, radios);
  if (checked.length > 1)
    await ctx.flag(
      group,
      `has ${checked.length} checked radios; one is checked at most (${SOURCE}).`,
    );
}

/** Presses `key` and checks focus moved one radio on (or back), wrapping, and checked it. */
async function step(
  ctx: PatternContext,
  radios: readonly number[],
  key: KeyName,
  forward: boolean,
) {
  const from = await ctx.active();
  const i = from === null ? -1 : radios.indexOf(from);
  const want = radios[(i + (forward ? 1 : radios.length - 1)) % radios.length] ?? null;
  await ctx.press(key);
  const to = await ctx.active();
  if (to === null || to !== want) {
    const outcome = to === from ? "focus stayed" : `focus went to ${await ctx.describe(to)}`;
    await ctx.flag(
      from,
      `${key} should move focus to the ${forward ? "next" : "previous"} radio, ${await ctx.describe(want)}, wrapping at the ends, but ${outcome} (${SOURCE}).`,
    );
    return to !== null && radios.includes(to);
  }
  if (!(await isChecked(ctx, to)))
    await ctx.flag(to, `${key} should check the radio it moves to (${SOURCE}).`);
  const checked = await checkedOf(ctx, radios);
  if (checked.length !== 1 || checked[0] !== to)
    await ctx.flag(
      to,
      `after ${key}, ${checked.length} radios are checked, and the focused one ${checked.includes(to) ? "is" : "isn't"} among them; the focused radio is the checked one (${SOURCE}).`,
    );
  return true;
}

/** Moves back to `target` with the arrows (which also checks it again). */
async function returnTo(ctx: PatternContext, radios: readonly number[], target: number) {
  for (let guard = radios.length * 2; guard > 0; guard--) {
    const now = await ctx.active();
    if (now === null || now === target || !radios.includes(now)) return;
    await ctx.press(radios.indexOf(target) > radios.indexOf(now) ? "ArrowDown" : "ArrowUp");
  }
}

/** Radio group: one tab stop on the checked radio, arrows that move and check, wrapping. */
export async function radioGroup(ctx: PatternContext): Promise<void> {
  const group = await ctx.one('[data-slot="radio-group"]');
  const radios = group === null ? [] : await ctx.all('input[type="radio"]', group);
  if (group === null || radios.length < 2) {
    ctx.problems.add(`the case has no radio group of two or more radios to check (${SOURCE}).`);
    return;
  }
  await checkStructure(ctx, group, radios);
  // One tab stop, on the checked radio: the walk follows the page's order, a radio group as one stop.
  await ctx.tabWalk();
  const start = (await checkedOf(ctx, radios))[0] ?? radios[0] ?? null;
  await ctx.focus(start);
  if (start !== null && !(await isChecked(ctx, start))) {
    await ctx.press("Space");
    if (!(await isChecked(ctx, start)))
      await ctx.flag(start, `Space should check the focused radio (${SOURCE}).`);
  }
  const keys = radioKeys(ctx.rtl);
  for (const key of keys.next) if (!(await step(ctx, radios, key, true))) return;
  await ctx.focusVisible(await ctx.active());
  for (const key of keys.previous) if (!(await step(ctx, radios, key, false))) return;
  // Past both ends and back: the arrows wrap.
  for (let guard = radios.length; guard > 0; guard--) {
    const now = await ctx.active();
    if (now === null || radios.indexOf(now) === radios.length - 1) break;
    if (!(await step(ctx, radios, "ArrowDown", true))) return;
  }
  if (!(await step(ctx, radios, keys.next[1] ?? "ArrowDown", true))) return;
  if (!(await step(ctx, radios, keys.previous[1] ?? "ArrowUp", false))) return;
  if (start !== null) await returnTo(ctx, radios, start);
}
