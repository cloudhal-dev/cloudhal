/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui), file
 * packages/core/src/testing/pattern-popups.ts (`modal`, `reopen`, `checkEscape`), at commit
 * 2fe525fb2823fa92d43477a264bb7a2186b25b2c. Copyright 2026 Vercel, Inc. Licensed under the
 * Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified by Cloudhal: mapped onto our markup (a native `<dialog>` opened by an Invoker Commands
 * button, `command="show-modal"`, closed by `command="close"`), driven in Chrome; the trigger's
 * `aria-expanded` is checked through each step, the dialog is opened with Enter and Space and
 * closed with Escape and its close button, and focus must return to the trigger each time.
 *
 * APG dialog (modal): https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
 * Native modal dialogs let Tab leave for the browser's own UI (HTML, the dialog element), so
 * focus leaving the page is accepted; focus on anything behind the dialog is not.
 */
import type { PatternContext } from "../context.ts";

const SOURCE = "APG dialog (modal), https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/";

const isOpen = async (ctx: PatternContext, popup: number) =>
  (await ctx.prop<boolean>(popup, "open")) === true;

/** The trigger's `aria-expanded`, given a moment (the overlay module syncs it from a MutationObserver). */
async function expectExpanded(ctx: PatternContext, trigger: number, want: "true" | "false") {
  if (await ctx.until(async () => (await ctx.attr(trigger, "aria-expanded")) === want, 500)) return;
  await ctx.flag(
    trigger,
    `has aria-expanded="${await ctx.attr(trigger, "aria-expanded")}" while its dialog is ${want === "true" ? "open" : "closed"}; it says "${want}".`,
  );
}

/** Presses `key` on the focused trigger and checks the dialog opened with focus inside. */
async function open(ctx: PatternContext, trigger: number, popup: number, key: "Enter" | "Space") {
  await ctx.press(key);
  if (!(await ctx.until(() => isOpen(ctx, popup), 1000))) {
    await ctx.flag(trigger, `${key} should open its dialog (${SOURCE}).`);
    return false;
  }
  const now = await ctx.active();
  if (!(await ctx.contains(popup, now)))
    await ctx.flag(
      popup,
      `opened with ${key}, but focus is on ${await ctx.describe(now)}; it moves into the dialog (${SOURCE}).`,
    );
  await expectExpanded(ctx, trigger, "true");
  return true;
}

/** Presses `key` and checks the dialog closed and focus came back to its trigger. */
async function close(ctx: PatternContext, popup: number, trigger: number, key: "Escape" | "Enter") {
  await ctx.press(key, { leave: true });
  if (!(await ctx.until(async () => !(await isOpen(ctx, popup)), 1000))) {
    await ctx.flag(popup, `${key} should close it (${SOURCE}).`);
    return false;
  }
  // The `close` event comes a task later: give anything listening to it the chance to move focus.
  await ctx.idle(200);
  await ctx.settle();
  const now = await ctx.active();
  if (now !== trigger)
    await ctx.flag(
      trigger,
      `focus should return here when ${key} closes the dialog, but went to ${await ctx.describe(now)} (${SOURCE}).`,
    );
  await expectExpanded(ctx, trigger, "false");
  return true;
}

/** Tab and Shift+Tab, past the dialog's stops: focus never lands on the page behind it. */
async function trap(ctx: PatternContext, popup: number, first: number | null) {
  const stops = (await ctx.tabStops(popup)).length;
  for (const key of ["Tab", "Shift+Tab"] as const) {
    for (let i = 0; i <= stops; i++) {
      await ctx.press(key, { leave: true });
      const now = await ctx.active();
      if (now !== null && !(await ctx.contains(popup, now))) {
        await ctx.flag(
          now,
          `took focus behind the open modal dialog after ${key}; it stays inside (${SOURCE}).`,
        );
        break;
      }
    }
    if (first !== null && !(await ctx.contains(popup, await ctx.active()))) await ctx.focus(first);
  }
}

/** Dialog: a named modal dialog, focus inside while open, Tab kept off the page, Escape and close. */
export async function dialog(ctx: PatternContext): Promise<void> {
  const trigger = await ctx.one('[aria-haspopup="dialog"]');
  const popup = await ctx.one("dialog");
  if (trigger === null || popup === null) {
    ctx.problems.add(`the case has no dialog with a trigger to check (${SOURCE}).`);
    return;
  }
  const id = await ctx.attr(popup, "id");
  const controls = (await ctx.attr(trigger, "aria-controls"))?.split(" ") ?? [];
  if (!id || !controls.includes(id))
    await ctx.flag(trigger, `opens a dialog it doesn't name with aria-controls (${SOURCE}).`);
  await expectExpanded(ctx, trigger, "false");
  await ctx.tabWalk();
  await ctx.focus(trigger);
  if (!(await open(ctx, trigger, popup, "Enter"))) return;
  const ax = await ctx.ax(popup);
  if (ax.role !== "dialog")
    await ctx.flag(popup, `is exposed as "${ax.role}", not a dialog (${SOURCE}).`);
  if (!ax.name) await ctx.flag(popup, `has no accessible name; its title labels it (${SOURCE}).`);
  if (!(await ctx.matches(popup, ":modal")))
    await ctx.flag(popup, `is open but not modal; the page behind it stays usable (${SOURCE}).`);
  const first = await ctx.active();
  // A dialog that takes focus itself (no focusable child first) is a container, not a control.
  if (first !== popup) await ctx.focusVisible(first);
  await trap(ctx, popup, first);
  if (!(await close(ctx, popup, trigger, "Escape"))) return;
  if ((await ctx.active()) !== trigger) await ctx.focus(trigger);
  if (!(await open(ctx, trigger, popup, "Space"))) return;
  const closer = await ctx.one('[command="close"]', popup);
  if (closer === null) {
    await ctx.flag(popup, `has no close button (${SOURCE}).`);
    return;
  }
  await ctx.focus(closer);
  await close(ctx, popup, trigger, "Enter");
}
