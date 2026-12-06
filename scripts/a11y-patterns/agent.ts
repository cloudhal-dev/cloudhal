/**
 * RFC-0056 §2 in the Chrome tier: `render_page`'s `agent` checks (the same in-page code, after its
 * prelude) on each gallery page, where they are failures, not warnings: the kit and the primitives
 * must read well to a browser agent.
 */
import { AGENT_CHECKS } from "../../packages/mcp-server/src/render/checks/agent.ts";
import { PRELUDE } from "../../packages/mcp-server/src/render/checks/prelude.ts";
import type { Tab } from "./browser.ts";

/** The prelude and the agent part, returning every check (only the agent ones can fire). */
export const AGENT_SCRIPT = [
  "(async () => {",
  PRELUDE,
  AGENT_CHECKS,
  "  return ids.map((id) => out[id]).filter((c) => c.count > 0);",
  "})()",
].join("\n");

interface Found {
  id: string;
  count: number;
  examples: string[];
}

/** The agent checks' findings on the open page, one problem line per example. */
export async function agentProblems(tab: Tab): Promise<string[]> {
  const found = (await tab.evaluate<Found[]>(AGENT_SCRIPT)) ?? [];
  return found.flatMap((c) =>
    c.examples.map((e) => `${e}: ${c.id}, how a browser agent reads the page (RFC-0056 §2).`),
  );
}
