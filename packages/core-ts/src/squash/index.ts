/** RFC-0059 §4.4 (#677): the opt-in squash of old agent snapshots. */
export { type SquashJobOptions, squashJob } from "./job.ts";
export { assertNotSquashed, squashedInto } from "./pointer.ts";
export { squashAfterMs } from "./rules.ts";
export { runSquash, type SquashRunOptions, type SquashRunResult } from "./run.ts";
