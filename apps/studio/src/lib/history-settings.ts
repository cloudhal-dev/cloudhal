/**
 * Site settings › Snapshot history (RFC-0059 §4.4, #889): `Site.history.squash`, after how many
 * days the automatic snapshots of an agent's session or run fold into its last one. No `squash`
 * means off. What folded cannot come back, so whatever makes more fold asks first (`foldsMore`).
 */
import type { Site } from "@cloudhal/core-contracts";

/** The days suggested when someone switches it on, and the contract's range (`P1D`–`P999D`). */
export const SQUASH_DEFAULT_DAYS = 30;
export const SQUASH_MAX_DAYS = 999;

/** `P30D` → 30; undefined while folding is off. */
export function squashDaysOf(site: Pick<Site, "history">): number | undefined {
  const after = site.history?.squash?.after;
  return after === undefined ? undefined : parseSquashDays(after.slice(1, -1));
}

/** What a person typed as days: a whole number from 1 to 999, else undefined. */
export function parseSquashDays(text: string): number | undefined {
  return /^[1-9]\d{0,2}$/.test(text) ? Number(text) : undefined;
}

/**
 * The site with folding after `days`, or off. Other history settings stay as they are; `history`
 * goes when nothing is left in it.
 */
export function withSquash(site: Site, days: number | undefined): Site {
  const { history, ...rest } = site;
  const { squash: _old, ...others } = history ?? {};
  if (days !== undefined)
    return { ...rest, history: { ...others, squash: { after: `P${days}D` } } };
  return Object.keys(others).length > 0 ? { ...rest, history: others } : rest;
}

/** Whether going from `saved` to `next` days makes snapshots fold that would have stayed. */
export function foldsMore(saved: number | undefined, next: number | undefined): boolean {
  return next !== undefined && (saved === undefined || next < saved);
}
