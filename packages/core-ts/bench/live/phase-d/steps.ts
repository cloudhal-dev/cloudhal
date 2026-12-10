/**
 * Phase D's measurement steps (#680), the same on Miniflare (`../miniflare.ts`) and the workerd
 * cluster (`../cluster.ts`): §6a.9's crowd on a live body, and person-to-person presence in a live
 * body with people only and beside 100 agents writing the same body. `quick` is a local check.
 */
import type { SwarmTarget } from "../phase-b/target.ts";
import { bodyCrowd } from "./crowd.ts";
import { bodyPresence } from "./presence.ts";

export type PhaseDStep = readonly [name: string, run: (t: SwarmTarget) => Promise<unknown>];

export function phaseDSteps(quick: boolean): PhaseDStep[] {
  const seconds = quick ? 3 : 20;
  const people = quick ? 6 : 40;
  const agents = quick ? 6 : 100;
  const callEveryMs = quick ? 600 : 2_000;
  const presence = { people: quick ? 3 : 10, hot: 4, seconds, callEveryMs };
  return [
    [
      `bodyCrowd${people}`,
      (t) =>
        bodyCrowd(t, {
          people,
          agents,
          hot: quick ? 2 : 4,
          seconds,
          typeEveryMs: 200,
          callEveryMs,
        }),
    ],
    ["bodyPresence", (t) => bodyPresence(t, { ...presence, agents: 0 })],
    ["bodyPresenceAgents", (t) => bodyPresence(t, { ...presence, agents })],
  ];
}
