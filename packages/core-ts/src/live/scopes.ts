/**
 * Claim scopes (RFC-0058 §6, §6a.4): when two `LiveLocator`s on one node cover the same part of
 * it. Claims are checked for overlap when they are made, so this is the one rule the claim book,
 * the queue, preemption and the landing decision share.
 *
 * - Locators on other sites or nodes never overlap; explicit, different locales never overlap.
 * - A node-level locator (no field, block or pointer) overlaps everything on the node.
 * - A block without a field is a block of `body`, so the field `body` overlaps its blocks.
 * - Different fields never overlap; within one field, a field-level locator overlaps all of it,
 *   different blocks never overlap, and JSON Pointers overlap when one is a prefix of the other
 *   (at a `/` boundary; `""` is the whole field).
 * - Anything this cannot tell apart (a pointer with no field against a field) counts as overlap.
 * `range` is ignored: claims are block sized.
 */
import type { LiveClaim, LiveLocator } from "@cloudhal/core-contracts";
import { nonEmpty } from "./notices.ts";

/** A claim's or work item's scope: one locator or more, each copied. */
export const scopeOf = (locators: readonly LiveLocator[]): LiveClaim["scope"] =>
  nonEmpty(locators.map((at) => ({ ...at, node: { ...at.node } })));

/** The field a locator addresses: a block alone is a block of `body`. */
export const fieldOf = (at: LiveLocator): string | undefined =>
  at.field ?? (at.block !== undefined ? "body" : undefined);

/** True for a locator that names the whole node. */
export const isNodeLevel = (at: LiveLocator): boolean =>
  fieldOf(at) === undefined && at.pointer === undefined;

/** True when one JSON Pointer is the other or lies inside it. */
export function pointersOverlap(a: string, b: string): boolean {
  if (a === b || a === "" || b === "") return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** True when both locators are on the same node (and site). */
export function sameNode(a: LiveLocator, b: LiveLocator): boolean {
  return a.siteId === b.siteId && a.node.kind === b.node.kind && a.node.id === b.node.id;
}

/** RFC-0058 §6's overlap of two locators. */
export function overlaps(a: LiveLocator, b: LiveLocator): boolean {
  if (!sameNode(a, b)) return false;
  if (a.locale !== undefined && b.locale !== undefined && a.locale !== b.locale) return false;
  if (isNodeLevel(a) || isNodeLevel(b)) return true;
  const fa = fieldOf(a);
  const fb = fieldOf(b);
  // A pointer with no field is read against the node; it cannot be told apart from a field.
  if (fa === undefined || fb === undefined) {
    return fa !== fb || pointersOverlap(a.pointer ?? "", b.pointer ?? "");
  }
  if (fa !== fb) return false;
  if (a.block !== undefined && b.block !== undefined) {
    if (a.block !== b.block) return false;
    return (
      a.pointer === undefined || b.pointer === undefined || pointersOverlap(a.pointer, b.pointer)
    );
  }
  if (a.block !== undefined || b.block !== undefined) {
    // One is a block, the other the field or a pointer into the field: only a field-level
    // locator surely covers the block; a field pointer might, so it counts as overlap too.
    return true;
  }
  if (a.pointer === undefined || b.pointer === undefined) return true;
  return pointersOverlap(a.pointer, b.pointer);
}

/** True when any locator of one scope overlaps any of the other. */
export function scopesOverlap(a: readonly LiveLocator[], b: readonly LiveLocator[]): boolean {
  return a.some((x) => b.some((y) => overlaps(x, y)));
}

/** The locators of `scope` that overlap any of `others`. */
export const overlapping = (
  scope: readonly LiveLocator[],
  others: readonly LiveLocator[],
): LiveLocator[] => scope.filter((x) => others.some((y) => overlaps(x, y)));

/** The distinct blocks a scope names. */
export function blocksOf(scope: readonly LiveLocator[]): string[] {
  const out = new Set<string>();
  for (const at of scope) if (at.block !== undefined) out.add(at.block);
  return [...out];
}

/**
 * True when every locator is block sized: a block, a pointer, or a field other than `body`
 * (one value). A node-level or whole-`body` locator covers an unknown number of blocks.
 */
export const isBlockSized = (scope: readonly LiveLocator[]): boolean =>
  scope.every(
    (at) => !isNodeLevel(at) && !(fieldOf(at) === "body" && at.block === undefined && !at.pointer),
  );

/** The locator of one body block. */
export const blockLocator = (
  base: Pick<LiveLocator, "siteId" | "node">,
  block: string,
): LiveLocator => ({ siteId: base.siteId, node: { ...base.node }, field: "body", block });

/**
 * The free candidates nearest the wanted scope, in the node's document order: `candidates` are
 * the node's addressable scopes (its blocks and fields, in order), `free` says which are free.
 * Distance is the gap in that order to the nearest wanted locator; ties keep document order.
 */
export function nearestFree(
  wanted: readonly LiveLocator[],
  candidates: readonly LiveLocator[],
  isFree: (at: LiveLocator) => boolean,
  limit: number,
): LiveLocator[] {
  const anchors: number[] = [];
  candidates.forEach((at, i) => {
    if (wanted.some((w) => overlaps(w, at))) anchors.push(i);
  });
  const ranked: { at: LiveLocator; distance: number; i: number }[] = [];
  candidates.forEach((at, i) => {
    if (!isFree(at)) return;
    const distance = anchors.length
      ? Math.min(...anchors.map((a) => Math.abs(a - i)))
      : Number.MAX_SAFE_INTEGER;
    ranked.push({ at, distance, i });
  });
  ranked.sort((x, y) => x.distance - y.distance || x.i - y.i);
  return ranked.slice(0, limit).map((r) => r.at);
}
