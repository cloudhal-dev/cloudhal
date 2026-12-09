/**
 * How much of a client's pending steps one batch takes (RFC-0058 §4, §10): at most
 * `MAX_BATCH_STEPS` steps and `MAX_BATCH_BYTES` of frame, envelope included, as UTF-8 JSON. The
 * rest waits for the next batch, so one batch stays in flight. A single step over the byte budget
 * still goes alone (a step cannot be split here): the editor keeps pastes below it.
 */
import type { Step } from "@tiptap/pm/transform";
import { BATCH_ENVELOPE_BYTES, MAX_BATCH_BYTES, MAX_BATCH_STEPS } from "./limits.ts";

export interface BatchLimits {
  /** Steps per batch (default `MAX_BATCH_STEPS`). */
  steps?: number;
  /** Frame bytes per batch (default `MAX_BATCH_BYTES`). */
  bytes?: number;
}

const encoder = new TextEncoder();

/** How many of `steps`, from the start, the next batch takes (at least one when there are any). */
export function batchLength(steps: readonly Step[], limits: BatchLimits = {}): number {
  const most = Math.min(steps.length, limits.steps ?? MAX_BATCH_STEPS);
  const budget = (limits.bytes ?? MAX_BATCH_BYTES) - BATCH_ENVELOPE_BYTES;
  let bytes = 0;
  for (let i = 0; i < most; i++) {
    // One comma between steps in the frame's array.
    bytes += encoder.encode(JSON.stringify((steps[i] as Step).toJSON())).length + (i ? 1 : 0);
    if (bytes > budget) return Math.max(1, i);
  }
  return most;
}
