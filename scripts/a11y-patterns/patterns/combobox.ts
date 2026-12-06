/**
 * RFC-0055 P5h: the APG combobox pattern (a listbox popup, list autocomplete) on the kit's search
 * modal. Written for Cloudhal from the APG examples (no UI SDK port):
 * - the link opens the modal with focus in the field, which is a combobox (`aria-autocomplete`
 *   list, `aria-expanded`, `aria-controls` naming the listbox);
 * - typing shows options (`aria-expanded` true), each named, in a listbox with its own name, not
 *   the dialog's (read only then: Chrome leaves an empty listbox out of the tree);
 * - DOM focus stays in the field while ↓ and ↑ move `aria-activedescendant` over the options,
 *   with exactly one `aria-selected` (and `data-active`, RFC-0055 §11) on the active one;
 * - Escape closes the modal and focus goes back to the link.
 *
 * APG combobox: https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 */
import type { PatternContext } from "../context.ts";

const SOURCE = "APG combobox, https://www.w3.org/WAI/ARIA/apg/patterns/combobox/";

/** The field's combobox semantics, and its listbox; the listbox's handle, or null. */
async function semantics(ctx: PatternContext, input: number): Promise<number | null> {
  const ax = await ctx.ax(input);
  if (ax.role !== "combobox")
    await ctx.flag(input, `is exposed as "${ax.role}", not a combobox (${SOURCE}).`);
  if ((await ctx.attr(input, "aria-autocomplete")) !== "list")
    await ctx.flag(input, `needs aria-autocomplete="list": its popup suggests (${SOURCE}).`);
  if ((await ctx.attr(input, "aria-expanded")) === null)
    await ctx.flag(input, `needs aria-expanded, saying whether its listbox shows (${SOURCE}).`);
  const id = await ctx.attr(input, "aria-controls");
  const list = id ? await ctx.one(`[id="${id}"]`) : null;
  if (list === null || (await ctx.attr(list, "role")) !== "listbox") {
    await ctx.flag(input, `aria-controls should name its listbox (${SOURCE}).`);
    return null;
  }
  return list;
}

/**
 * The listbox's own name, read once it shows options: Chrome leaves an empty listbox out of the
 * accessibility tree, so before typing its name reads as empty.
 */
async function listName(ctx: PatternContext, list: number): Promise<void> {
  const dialog = await ctx.one("dialog");
  const name = (await ctx.ax(list)).name;
  if (!name) await ctx.flag(list, `has no accessible name (${SOURCE}).`);
  else if (dialog !== null && name === (await ctx.ax(dialog)).name)
    await ctx.flag(list, `repeats the dialog's name "${name}"; it needs its own (RFC-0055 §11).`);
}

/** The active option: aria-activedescendant names it, and it alone is selected and marked. */
async function activeOption(ctx: PatternContext, input: number): Promise<string | null> {
  const id = await ctx.attr(input, "aria-activedescendant");
  const selected = await ctx.all('[role="option"][aria-selected="true"]');
  if (selected.length > 1)
    await ctx.flag(selected[1] ?? null, `is a second selected option; one is active (${SOURCE}).`);
  if (!id) return null;
  const option = await ctx.one(`[id="${id}"]`);
  if (option === null) return null;
  if ((await ctx.attr(option, "aria-selected")) !== "true")
    await ctx.flag(option, `is the active option without aria-selected="true" (${SOURCE}).`);
  if (!(await ctx.matches(option, "[data-active]")))
    await ctx.flag(option, "is the active option without data-active (RFC-0055 §11).");
  return id;
}

/** Combobox: open from the link, type, move with the arrows, close with Escape. */
export async function combobox(ctx: PatternContext): Promise<void> {
  const trigger = await ctx.one("[data-ch-search-open]");
  const input = await ctx.one('[data-slot="search-input"]');
  if (trigger === null || input === null) {
    ctx.problems.add(`the case has no search link or field to check (${SOURCE}).`);
    return;
  }
  await ctx.tabWalk();
  await ctx.focus(trigger);
  await ctx.press("Enter");
  if (!(await ctx.until(async () => (await ctx.active()) === input, 2000))) {
    await ctx.flag(trigger, `Enter should open the search with focus in its field (${SOURCE}).`);
    return;
  }
  const list = await semantics(ctx, input);
  await ctx.type("bread");
  const shown = await ctx.until(
    async () =>
      (await ctx.attr(input, "aria-expanded")) === "true" &&
      (await ctx.all('[role="option"]')).length > 1,
    3000,
  );
  if (!shown) {
    await ctx.flag(
      input,
      `typing should show the listbox's options, aria-expanded true (${SOURCE}).`,
    );
    return;
  }
  if (list !== null) await listName(ctx, list);
  const options = await ctx.all('[role="option"]', list);
  for (const o of options)
    if (!(await ctx.ax(o)).name) await ctx.flag(o, `has no accessible name (${SOURCE}).`);
  const first = await activeOption(ctx, input);
  await ctx.press("ArrowDown");
  const second = await activeOption(ctx, input);
  if ((await ctx.active()) !== input)
    await ctx.flag(input, `↓ moved DOM focus away from the field; it stays there (${SOURCE}).`);
  if (second === null || second === first) {
    await ctx.flag(input, `↓ should move aria-activedescendant to the next option (${SOURCE}).`);
    return;
  }
  await ctx.press("ArrowUp");
  if ((await activeOption(ctx, input)) !== first)
    await ctx.flag(input, `↑ should move aria-activedescendant back (${SOURCE}).`);
  await ctx.press("Escape");
  if ((await ctx.one("dialog[open]")) !== null)
    await ctx.flag(input, `Escape should close the search (${SOURCE}).`);
  else if ((await ctx.active()) !== trigger)
    await ctx.flag(
      trigger,
      `after Escape focus is on ${await ctx.describe(await ctx.active())}; it goes back to the link that opened the search (${SOURCE}).`,
    );
}
