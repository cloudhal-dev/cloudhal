/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui), file
 * packages/core/src/testing/pattern-controls.ts (`disclosure`, `checkToggles`), at commit
 * 2fe525fb2823fa92d43477a264bb7a2186b25b2c. Copyright 2026 Vercel, Inc. Licensed under the
 * Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified by Cloudhal: mapped onto our markup, a native `<details>`/`<summary>` (no
 * `aria-expanded` attribute: the browser exposes the expanded state, read here from Chrome's
 * accessibility tree and checked against `details.open` after every key), driven in Chrome.
 *
 * APG disclosure: https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
 */
import type { PatternContext } from "../context.ts";

const SOURCE = "APG disclosure, https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/";

/** Chrome's roles for a disclosure trigger: a button, or a native summary. */
const TRIGGER_ROLES = new Set(["button", "DisclosureTriangle"]);

/** Whether the panel is open, flagging an expanded state that says otherwise. */
async function openState(ctx: PatternContext, summary: number, details: number): Promise<boolean> {
  const open = (await ctx.prop<boolean>(details, "open")) === true;
  const expanded = (await ctx.ax(summary)).properties.expanded;
  if (expanded !== undefined && expanded !== open)
    await ctx.flag(
      summary,
      `tells assistive technology expanded=${String(expanded)} while its panel is ${open ? "open" : "closed"} (${SOURCE}).`,
    );
  return open;
}

/** Presses `key` on the summary: the panel toggles and focus stays; pressed again, it toggles back. */
async function toggles(
  ctx: PatternContext,
  summary: number,
  details: number,
  key: "Enter" | "Space",
) {
  await ctx.focus(summary);
  const before = await openState(ctx, summary, details);
  await ctx.press(key);
  if ((await openState(ctx, summary, details)) === before) {
    await ctx.flag(summary, `${key} should ${before ? "close" : "open"} its panel (${SOURCE}).`);
    return;
  }
  if ((await ctx.active()) !== summary)
    await ctx.flag(
      summary,
      `${key} moved focus to ${await ctx.describe(await ctx.active())}; it stays on the trigger (${SOURCE}).`,
    );
  await ctx.press(key);
  if ((await openState(ctx, summary, details)) !== before)
    await ctx.flag(
      summary,
      `${key} again should put its panel back ${before ? "open" : "closed"} (${SOURCE}).`,
    );
}

/** Disclosure: a named trigger exposing its expanded state, which Enter and Space toggle. */
export async function disclosure(ctx: PatternContext): Promise<void> {
  const details = await ctx.one("details");
  const summary = details === null ? null : await ctx.one("summary", details);
  if (details === null || summary === null) {
    ctx.problems.add(`the case has no disclosure to check (${SOURCE}).`);
    return;
  }
  const ax = await ctx.ax(summary);
  if (!ax.name) await ctx.flag(summary, `has no accessible name (${SOURCE}).`);
  if (!TRIGGER_ROLES.has(ax.role))
    await ctx.flag(
      summary,
      `is exposed as "${ax.role}"; it shows and hides content, so it's a button (${SOURCE}).`,
    );
  if (typeof ax.properties.expanded !== "boolean")
    await ctx.flag(
      summary,
      `exposes no expanded state, so a screen reader can't tell open from closed (${SOURCE}).`,
    );
  await ctx.tabWalk();
  for (const key of ["Enter", "Space"] as const) await toggles(ctx, summary, details, key);
}
