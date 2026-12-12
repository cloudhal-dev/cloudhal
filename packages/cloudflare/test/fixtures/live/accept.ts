/**
 * RFC-0058 E8: a run's body branch accepted past the body's room, as the run review's `accept`
 * does over REST (`POST …/proposals/:id/accept`). `/proposal` files a branch on the article (an
 * agent's `run_branch`, filed without a write); `/proposal/accept` accepts it (`ops`: some of it)
 * through a store opened with the admin Worker's observer (`liveStoreObserver`), so the write is
 * §5's outside write: the room stores the people's typing first and hears of the accept after.
 */
import type { BodyOp, SiteGraphStoreOptions } from "@cloudhal/core-ts";
import { LiveSettingsStore, ProposalError, SiteGraphStore } from "@cloudhal/core-ts";
import { liveStoreObserver } from "../../../src/live-mcp.ts";

const BOT = { kind: "agent" as const, id: "key_01J0EFB0T1", name: "Bot" };
const OLIVE = { kind: "human" as const, id: "user_01HZX9OO44", name: "Olive" };

type Env = Parameters<typeof liveStoreObserver>[0];

/** Files `{siteId, entryId, ops, runId}` as the run's branch on the article. */
export async function fileBranch(options: SiteGraphStoreOptions, request: Request) {
  const input = (await request.json()) as {
    siteId: string;
    entryId: string;
    ops: BodyOp[];
    runId: string;
  };
  const proposal = await new SiteGraphStore(options).proposals.create({
    siteId: input.siteId,
    nodeId: input.entryId,
    ops: input.ops,
    actor: BOT,
    runId: input.runId,
    landing: "run_branch",
  });
  return Response.json(proposal);
}

/** Accepts `{siteId, id, ops?}` as Olive, the site at `coordination` so the store asks the room. */
export async function acceptBranch(env: Env, options: SiteGraphStoreOptions, request: Request) {
  const { siteId, id, ops } = (await request.json()) as {
    siteId: string;
    id: string;
    ops?: number[];
  };
  const settings = new LiveSettingsStore(options.sql);
  if ((await settings.level(siteId)) !== "coordination")
    await settings.save(siteId, "coordination", 0, OLIVE.id);
  const store = new SiteGraphStore({ ...options, ...liveStoreObserver(env, options.sql) });
  try {
    return Response.json({ proposal: await store.proposals.accept(id, OLIVE, ops) });
  } catch (error) {
    const code = error instanceof ProposalError ? error.code : String(error);
    return Response.json({ error: code }, { status: 409 });
  }
}
