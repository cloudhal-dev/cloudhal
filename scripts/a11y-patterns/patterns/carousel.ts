/**
 * Cloudhal's own check, not ported: UI SDK's `checkPattern` has no carousel at commit 2fe525fb.
 * It follows the same conventions (`../context.ts`) against our carousel markup (RFC-0027) and
 * the carousel module.
 *
 * APG carousel: https://www.w3.org/WAI/ARIA/apg/patterns/carousel/
 */
import type { PatternContext } from "../context.ts";
import { arrowsFor } from "../keys.ts";

const SOURCE = "APG carousel, https://www.w3.org/WAI/ARIA/apg/patterns/carousel/";

interface Parts {
  readonly box: number;
  readonly track: number;
  readonly slides: readonly number[];
  readonly prev: number;
  readonly next: number;
  readonly marks: readonly number[];
}

async function partsOf(ctx: PatternContext): Promise<Parts | null> {
  const box = await ctx.one('[data-slot="carousel"]');
  if (box === null) return null;
  const track = await ctx.one('[data-slot="carousel-track"]', box);
  const prev = await ctx.one('[data-ch-carousel="prev"]', box);
  const next = await ctx.one('[data-ch-carousel="next"]', box);
  if (track === null || prev === null || next === null) return null;
  const slides = await ctx.all('[data-slot="carousel-slide"]', box);
  const marks = await ctx.all('[data-slot="carousel-markers"] a', box);
  return { box, track, slides, prev, next, marks };
}

/** The current slide by its marker (`aria-current`), or -1. */
async function current(ctx: PatternContext, p: Parts): Promise<number> {
  for (const [i, m] of p.marks.entries())
    if ((await ctx.attr(m, "aria-current")) === "true") return i;
  return -1;
}

const reaches = (ctx: PatternContext, p: Parts, i: number) =>
  ctx.until(async () => (await current(ctx, p)) === i, 2000);

/** A named region with a role description; each slide a named group with one. */
async function checkStructure(ctx: PatternContext, p: Parts) {
  const ax = await ctx.ax(p.box);
  if (ax.role !== "region")
    await ctx.flag(p.box, `is exposed as "${ax.role}", not a region (${SOURCE}).`);
  if (!ax.name) await ctx.flag(p.box, `has no accessible name (${SOURCE}).`);
  if (!(await ctx.attr(p.box, "aria-roledescription")))
    await ctx.flag(p.box, `has no aria-roledescription naming it a carousel (${SOURCE}).`);
  for (const s of p.slides) {
    // An off-screen slide is inert, so out of the accessibility tree by design (APG hides the
    // slides not shown); which slides are inert is checked against the scroll position below.
    if ((await ctx.attr(s, "inert")) !== null) continue;
    const sax = await ctx.ax(s);
    if (sax.role !== "group" || !sax.name || !(await ctx.attr(s, "aria-roledescription")))
      await ctx.flag(s, `is a slide, so a named group with a role description (${SOURCE}).`);
  }
  for (const b of [p.prev, p.next]) {
    const bax = await ctx.ax(b);
    if (bax.role !== "button" || !bax.name) await ctx.flag(b, `is a named button (${SOURCE}).`);
  }
  const rotate = await ctx.one('[data-ch-carousel="rotate"]', p.box);
  const stops = await ctx.tabStops(p.box);
  if (rotate !== null && stops.includes(rotate) && stops[0] !== rotate)
    await ctx.flag(
      rotate,
      `stops and starts the rotation, so it comes first in Tab order (${SOURCE}).`,
    );
}

/** Presses `key` on `button` and checks the carousel moved to slide `to`, focus kept. */
async function moveBy(
  ctx: PatternContext,
  p: Parts,
  move: { button: number; key: "Enter" | "Space"; to: number },
) {
  const { button, key, to } = move;
  await ctx.focus(button);
  await ctx.press(key);
  if (!(await reaches(ctx, p, to))) {
    await ctx.flag(
      button,
      `${key} should move to slide ${to + 1}, but the current slide is ${(await current(ctx, p)) + 1} (${SOURCE}).`,
    );
    return false;
  }
  if ((await ctx.active()) !== button)
    await ctx.flag(
      button,
      `focus moved to ${await ctx.describe(await ctx.active())} after ${key}; it stays on the control (${SOURCE}).`,
    );
  return true;
}

/** Carousel: named region and slides, previous and next by Enter and Space, the slides' arrows. */
export async function carousel(ctx: PatternContext): Promise<void> {
  const p = await partsOf(ctx);
  if (p === null || p.slides.length < 2 || p.marks.length !== p.slides.length) {
    ctx.problems.add(
      `the case has no carousel with two or more slides, arrows and markers to check (${SOURCE}).`,
    );
    return;
  }
  const ready = await ctx.until(
    async () =>
      (await ctx.attr(p.prev, "data-ch-pending")) === null &&
      (await ctx.attr(p.next, "data-ch-pending")) === null,
    2000,
  );
  if (!ready)
    await ctx.flag(p.next, "the carousel module never showed the arrows (data-ch-pending stays).");
  await checkStructure(ctx, p);
  await ctx.tabWalk();
  if (!(await reaches(ctx, p, 0)))
    await ctx.flag(p.box, `marks no current slide (aria-current) once loaded (${SOURCE}).`);
  if ((await ctx.attr(p.box, "data-variant")) === "hero")
    for (const s of p.slides.slice(1))
      if ((await ctx.prop<boolean>(s, "inert")) !== true)
        await ctx.flag(
          s,
          `is out of view but reachable; slides out of view are inert (${SOURCE}).`,
        );
  if (await moveBy(ctx, p, { button: p.next, key: "Enter", to: 1 })) {
    // The slide now shown left `inert`, so its structure is checked here.
    await checkStructure(ctx, p);
    const live = await ctx.one("[aria-live]", p.box);
    if (live === null || !(await ctx.text(live)))
      await ctx.flag(p.box, `moved, but no live region names the slide now shown (${SOURCE}).`);
    if (p.slides.length === 2 && (await ctx.attr(p.next, "aria-disabled")) !== "true")
      await ctx.flag(
        p.next,
        `stays enabled at the last slide; it says aria-disabled="true" (${SOURCE}).`,
      );
    await moveBy(ctx, p, { button: p.prev, key: "Space", to: 0 });
  }
  // The slides scroll with the arrow keys, forward being the reading direction's.
  const { next, previous } = arrowsFor("horizontal", ctx.rtl);
  await ctx.focus(p.track);
  await ctx.press(next);
  if (!(await reaches(ctx, p, 1))) {
    await ctx.flag(
      p.track,
      `${next} on the slides should move to slide 2 (arrows follow the reading direction).`,
    );
    return;
  }
  await ctx.press(previous);
  if (!(await reaches(ctx, p, 0)))
    await ctx.flag(
      p.track,
      `${previous} on the slides should move back to slide 1 (arrows follow the reading direction).`,
    );
}
