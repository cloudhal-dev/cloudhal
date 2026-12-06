/**
 * RFC-0055 P5g: the APG sortable table pattern on a Table with sortable columns. Written for
 * Cloudhal from the APG example (no UI SDK port): each sortable header holds a button named by the
 * header's text (table.1.js draws it); at most one header has `aria-sort`; Enter on a button sorts
 * by that column, moving `aria-sort` there with focus kept, and the table's status line says how it
 * is sorted; Space turns the order the other way.
 *
 * APG sortable table: https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/
 */
import type { PatternContext } from "../context.ts";

const SOURCE =
  "APG sortable table, https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/";

/** The headers with `aria-sort`, flagging more than one. */
async function sorted(ctx: PatternContext): Promise<number[]> {
  const heads = await ctx.all("th[aria-sort]");
  if (heads.length > 1)
    await ctx.flag(
      heads[1] ?? null,
      `is a second header with aria-sort; only the sorted column has one (${SOURCE}).`,
    );
  return heads;
}

/** Table sort: header buttons, one aria-sort that follows Enter and Space, a status line. */
export async function tableSort(ctx: PatternContext): Promise<void> {
  const buttons = await ctx.all('th > [data-slot="table-sort"]');
  const status = await ctx.one('[data-slot="table-status"]');
  if (buttons.length === 0) {
    ctx.problems.add(`the case has no sort buttons in its headers to check (${SOURCE}).`);
    return;
  }
  if (status === null || (await ctx.attr(status, "role")) !== "status")
    ctx.problems.add(
      `the table has no status line (role status) to say how it is sorted (${SOURCE}).`,
    );
  for (const b of buttons) {
    const ax = await ctx.ax(b);
    if (ax.role !== "button")
      await ctx.flag(b, `is exposed as "${ax.role}", not a button (${SOURCE}).`);
    if (!ax.name)
      await ctx.flag(
        b,
        `has no accessible name: it should read as its column's header (${SOURCE}).`,
      );
  }
  await sorted(ctx);
  await ctx.tabWalk();
  const button = buttons[buttons.length - 1] as number;
  const header = async () => ((await ctx.matches(button, "[aria-sort] > *")) ? button : null);
  await ctx.focus(button);
  await ctx.press("Enter");
  const first = await sorted(ctx);
  if ((await header()) === null || first.length !== 1) {
    await ctx.flag(
      button,
      `Enter should sort by this column and move aria-sort to its header (${SOURCE}).`,
    );
    return;
  }
  const order = async () => ctx.attr(first[0] as number, "aria-sort");
  const before = await order();
  if ((await ctx.active()) !== button)
    await ctx.flag(
      button,
      `Enter moved focus to ${await ctx.describe(await ctx.active())}; it stays on the button (${SOURCE}).`,
    );
  if (status !== null && !(await ctx.text(status)).trim())
    await ctx.flag(
      status,
      `says nothing after a sort; it should say how the rows are sorted (${SOURCE}).`,
    );
  await ctx.press("Space");
  if ((await order()) === before)
    await ctx.flag(
      button,
      `Space should turn the order ${before === "ascending" ? "descending" : "ascending"} (${SOURCE}).`,
    );
}
